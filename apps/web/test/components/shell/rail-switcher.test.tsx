import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Team } from "@hindsight-os/shared";
import { useRouter } from "@/i18n/navigation";
import { api, company, ids, liveRunItem, me, profile } from "@test/fixtures";
import { mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { businessFunction, team, teamRoutes, waitingGroup } from "@/components/teams/test-fixtures";
import { ShellProvider } from "../../../src/components/shell/shell-context";
import { Sidebar } from "../../../src/components/shell/sidebar";

const otherOrganization = company({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f51", slug: "beta", name: "Beta Labs" });

/** Seven teams, so the menu shows more than five. Each team after the first holds one function of its own. */
const sevenTeams: Team[] = [
  team(),
  ...Array.from({ length: 6 }, (_, index) =>
    team({ id: `019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f9${index}`, name: `Team ${index + 2}`, slug: `team-${index + 2}`, agentIds: [] }),
  ),
];

const render = (options: { organizations?: ReturnType<typeof company>[]; live?: MockRoute["body"]; extra?: Parameters<typeof teamRoutes>[0] } = {}) => {
  mockFetch([
    { path: api("/companies"), body: { items: options.organizations ?? [company()] } },
    { path: api(`/companies/${ids.company}/runs/live`), body: options.live ?? { items: [] } },
    { path: api("/me"), body: me() },
    { path: api("/me/profile"), body: profile() },
    { path: api(`/companies/${ids.company}/plugins`), body: { items: [] } },
    ...teamRoutes(options.extra ?? {}),
  ]);
  globalThis.__hosTestPathname = "/c/acme/teams/video-production";
  return renderWithProviders(
    <ShellProvider>
      <Sidebar slug="acme" />
    </ShellProvider>,
    { company: company() },
  );
};

const trigger = () => screen.findByRole("button", { name: /^Change team\. Now showing Video Production in Acme Video/ });

describe("The switcher at the top of the rail", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it("reads as the organization over the team: the organization's name opens the overview, and the team's name opens the menu", async () => {
    render();
    const button = await trigger();
    const organization = await screen.findByRole("link", { name: "Acme Video. Open the overview of every team" });
    expect(organization).toHaveAttribute("href", "/c/acme/overview");
    expect(organization).toHaveClass("text-[11px]");
    expect(within(organization).getByText("Acme Video")).toBeInTheDocument();
    expect(within(button).queryByText("Acme Video")).toBeNull();
    expect(within(button).getByText("Video Production")).toHaveClass("font-semibold");
    // The organization's mark is a picture. It stays out of the control's name.
    expect(button.querySelector("[aria-hidden] [role=img], [aria-hidden][role=img]")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Switch organization" })).toBeNull();
    expect(screen.getAllByRole("button", { name: /^Change team/ })).toHaveLength(1);
  });

  it("names what waits on the team in the control", async () => {
    render({ extra: { groups: [waitingGroup()] } });
    await waitFor(async () => expect(await trigger()).toHaveAccessibleName("Change team. Now showing Video Production in Acme Video. 1 item waits on you. No agent works now."));
  });

  it("lists every team with its count and its state, then Add a team, and keeps every team option past five", async () => {
    const functions = sevenTeams.slice(1).map((entry, index) =>
      businessFunction({ id: `019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a9${index}`, slug: `fn-${index}`, name: `Function ${index}`, teamId: entry.id }),
    );
    render({
      extra: { teams: sevenTeams, functions: [businessFunction(), ...functions], groups: [waitingGroup()] },
      live: { items: [liveRunItem({ agent: { id: ids.cmo, name: "Casey Morgan", slug: "cmo" } })] },
    });
    await userEvent.setup().click(await trigger());
    const menu = await screen.findByRole("menu");
    const teamItems = within(menu).getAllByRole("menuitem").filter((item) => item.getAttribute("href")?.startsWith("/c/acme/teams/"));
    expect(teamItems).toHaveLength(7);
    expect(teamItems[0]).toHaveAttribute("href", "/c/acme/teams/video-production");
    await waitFor(() => expect(teamItems[0]).toHaveTextContent(/Video Production.*1.*working/));
    expect(teamItems[0]).toHaveAccessibleName(/^Video Production\s*, 1 item\s*, working$/);
    expect(teamItems[6]).toHaveTextContent(/Team 7.*idle/);
    expect(within(menu).getByRole("menuitem", { name: "Add a team" })).toHaveAttribute("href", "/catalog/acme");
  });

  it("shows one organization quietly, with Create an organization, and no list to switch", async () => {
    render();
    await userEvent.setup().click(await trigger());
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByText("Acme Video")).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "Create an organization" })).toHaveClass("text-muted-foreground");
    expect(within(menu).queryByText("Organizations")).toBeNull();
  });

  it("lists the other organizations at the foot of the menu, and switches to one", async () => {
    render({ organizations: [company(), otherOrganization] });
    const user = userEvent.setup();
    await user.click(await trigger());
    const menu = await screen.findByRole("menu");
    await within(menu).findByRole("menuitem", { name: "Beta Labs" });
    expect(within(menu).getByText("Organizations")).toBeInTheDocument();
    await user.click(within(menu).getByRole("menuitem", { name: "Beta Labs" }));
    expect(useRouter().push).toHaveBeenCalledWith("/c/beta");
  });

  it("opens the create organization dialog", async () => {
    render();
    const user = userEvent.setup();
    await user.click(await trigger());
    await user.click(await screen.findByRole("menuitem", { name: "Create an organization" }));
    expect(await screen.findByLabelText("Slug")).toBeInTheDocument();
    expect(useRouter().push).not.toHaveBeenCalledWith("/auth");
  });

  it("works from the keyboard: Enter opens, the arrows move, Escape closes and focus returns", async () => {
    render({ extra: { teams: [team(), team({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f99", name: "Support", slug: "support", agentIds: [] })] } });
    const user = userEvent.setup();
    const button = await trigger();
    button.focus();
    await user.keyboard("{Enter}");
    const menu = await screen.findByRole("menu");
    await user.keyboard("{ArrowDown}");
    await waitFor(() => expect(menu).toContainElement(document.activeElement as HTMLElement));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(button).toHaveFocus();
    await user.keyboard(" ");
    expect(await screen.findByRole("menu")).toBeInTheDocument();
  });
});
