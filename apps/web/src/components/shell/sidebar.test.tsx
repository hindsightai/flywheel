import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, company, me, session } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { rememberRecentTask, resetRecentTasksCache } from "@/lib/recent-tasks";
import { usePaletteOpen } from "@/lib/palette-store";
import { FOLDED_ITEMS, NAV_ITEMS } from "@/components/nav-items";
import { ShellProvider } from "./shell-context";
import { Sidebar } from "./sidebar";

function PaletteState() {
  return <output data-testid="palette-open">{String(usePaletteOpen())}</output>;
}

const routes = () => [
  { path: api("/companies"), body: { items: [company()] } },
  { path: api("/me"), body: me() },
  { path: api("/auth/session"), body: session() },
  { path: api(`/companies/${company().id}/plugins`), body: { items: [] } },
];

describe("Sidebar", () => {
  beforeEach(() => {
    resetRecentTasksCache();
    window.localStorage.clear();
  });

  /**
   * P11d D4. The gallery sat fifth of five in the work group and was called Artifacts, and the word "deliverable"
   * reached one sub-row in the whole web app. The thing the company hands over is what the Boss came to see, so it
   * goes first. This reverses P10c R34, which gave the place to Objectives; they keep the second place and the label
   * the Boss uses.
   */
  it("puts the deliverables first in the work group, with the objectives next, at the routes they already had", async () => {
    mockFetch(routes());
    renderWithProviders(
      <ShellProvider>
        <Sidebar slug="acme" />
      </ShellProvider>,
      { company: company() },
    );
    const nav = screen.getByRole("navigation", { name: "Navigation" });
    expect(within(nav).getByRole("link", { name: "Objectives" })).toHaveAttribute("href", "/c/acme/goals");
    // The label is the Boss's word, so "Goals" must be gone from the rail entirely, not merely moved.
    expect(within(nav).queryByRole("link", { name: "Goals" })).toBeNull();
    /*
     * The label is the only half that changes. The record stays an artifact in the data and in the API, and the
     * route stays /artifacts, so a link the Boss saved still opens.
     */
    expect(within(nav).getByRole("link", { name: "Deliverables" })).toHaveAttribute("href", "/c/acme/artifacts");
    expect(within(nav).queryByRole("link", { name: "Artifacts" })).toBeNull();
    const work = NAV_ITEMS.filter((item) => item.group === "work").map((item) => item.id);
    expect(work.slice(0, 2)).toEqual(["artifacts", "goals"]);
    expect(FOLDED_ITEMS.map((item) => item.id)).not.toContain("goals");
  });

  it("is the company's home: its name at the top, twelve entries in three groups, the viewer at the bottom", async () => {
    mockFetch(routes());
    globalThis.__hosTestPathname = "/c/acme/agents/019a";
    renderWithProviders(
      <ShellProvider>
        <Sidebar slug="acme" inboxCount={3} />
      </ShellProvider>,
      { company: company() },
    );
    expect(await screen.findByText("Acme Video")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Switch company" })).toHaveTextContent("Acme Video");
    const nav = screen.getByRole("navigation", { name: "Navigation" });
    const links = within(nav).getAllByRole("link").map((link) => link.getAttribute("href"));
    expect(links).toEqual([
      "/c/acme",
      "/c/acme/overview",
      "/c/acme/inbox",
      "/c/acme/artifacts",
      "/c/acme/goals",
      "/c/acme/tasks",
      "/c/acme/projects",
      "/c/acme/routines",
      "/c/acme/agents",
      "/c/acme/skills",
      "/c/acme/connectors",
      "/c/acme/browser",
      "/c/acme/audit",
    ]);
    expect(within(nav).getByText("Work")).toBeInTheDocument();
    expect(within(nav).getByText("Company")).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "Agents" })).toHaveAttribute("aria-current", "page");
    // The company root is a prefix of every page; only the root itself lights the Chief's row.
    expect(within(nav).getByRole("link", { name: "Chief" })).not.toHaveAttribute("aria-current");
    expect(within(nav).getByRole("link", { name: /Inbox/ })).toHaveTextContent("3");
    // P9 rule 7: the active row is a quiet fill, not the brand gradient.
    expect(within(nav).getByRole("link", { name: "Agents" }).className).not.toContain("gradient");
    // The things that used to be entries are gone from the rail; they live in the palette and inside pages.
    for (const gone of ["Approvals", "Decisions", "Org chart", "Settings", "Costs"]) expect(within(nav).queryByRole("link", { name: gone })).toBeNull();
    expect(await screen.findByRole("button", { name: /Account menu/ })).toBeInTheDocument();
  });

  it("opens the palette from Search and the task dialog from New task", async () => {
    mockFetch([...routes(), { path: api(`/companies/${company().id}/agents`), body: { items: [] } }, { path: api(`/companies/${company().id}/projects`), body: { items: [] } }, { path: api(`/companies/${company().id}/goals`), body: { items: [] } }]);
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
    expect(screen.getByRole("link", { name: "Agents" })).toHaveAttribute("title", "Agents");
    expect(screen.getByRole("navigation", { name: "Navigation" }).parentElement).toHaveClass("w-14");
  });
});
