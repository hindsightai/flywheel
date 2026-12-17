import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { useRouter } from "@/i18n/navigation";
import { queryKeys } from "@/lib/api/keys";
import { agent, api, company, ids, me } from "@test/fixtures";
import { apiError, mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { skill } from "@/components/skills/test-fixtures";
import { businessFunction, functionIds, routine, team, teamIds, teamRoutes } from "@/components/teams/test-fixtures";
import { TeamSettings } from "../../../src/components/teams/team-settings";
import type { TeamSettingsPage } from "../../../src/components/teams/team-settings-pages";

const renderWith = (routines: ReturnType<typeof routine>[], section: TeamSettingsPage = "routines") => {
  mockFetch([{ path: api("/me"), body: me() }, { path: api(`/companies/${ids.company}/routines`), body: { items: routines } }, ...teamRoutes({ routines })]);
  return renderWithProviders(<TeamSettings teamSlug="video-production" section={section} />, { company: company() });
};

describe("TeamSettings", () => {
  /** The Rules page holds the team's rules, then the setup changes. */
  it("shows the setup changes on the Rules page, under the team's rules", async () => {
    const change = { id: ids.task1, identifier: "ACME-40", title: "Title one", kind: "note" as const, status: "done" as const, change: "The change of the lead", quote: null, personName: null, link: null, saidAt: null, doneAt: "2026-11-21T10:00:00.000Z" };
    mockFetch([{ path: api("/me"), body: me() }, { path: api(`/companies/${ids.company}/routines`), body: { items: [] } }, ...teamRoutes({ setupChanges: { [teamIds.video]: [change] } })]);
    renderWithProviders(<TeamSettings teamSlug="video-production" section="rules" />, { company: company() });
    const rules = await screen.findByTestId("team-rules");
    const changes = await screen.findByTestId("setup-changes");
    expect(within(changes).getByText("The change of the lead")).toBeInTheDocument();
    expect(rules.compareDocumentPosition(changes) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  /** Each part of the settings is its own page. The menu links to each page and marks the one the person is on. */
  it("shows one settings page at a time, under a menu that marks the current page", async () => {
    renderWith([routine()]);
    expect(await screen.findByText("Daily start")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Routines" })).toBeInTheDocument();
    expect(screen.queryByTestId("team-rules")).toBeNull();
    expect(screen.queryByTestId("team-plans")).toBeNull();
    expect(screen.queryByTestId("delete-section")).toBeNull();
    const menu = screen.getByRole("navigation", { name: "Settings sections" });
    const links = within(menu).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual(["General", "Business functions", "Rules", "Plans", "Routines", "Skills", "Tools", "Spend", "Delete"]);
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["general", "functions", "rules", "plans", "routines", "skills", "tools", "spend", "delete"].map((page) => `/c/acme/teams/video-production/settings/${page}`));
    expect(within(menu).getByRole("link", { current: "page" })).toHaveTextContent("Routines");
    // One h1, the team's name. The crumbs say which settings page this is.
    const header = screen.getByTestId("page-header");
    expect(screen.getByRole("heading", { level: 1, name: "Video Production" })).toBeInTheDocument();
    expect(within(header).getByRole("link", { name: "Video Production" })).toHaveAttribute("href", "/c/acme/teams/video-production");
    expect(within(header).getByRole("link", { name: "Settings" })).toHaveAttribute("href", "/c/acme/teams/video-production/settings/general");
    expect(within(header).getAllByText("Routines")).toHaveLength(1);
  });

  it("names the team and its lead on the General page, and sends the person to Agents for the agents", async () => {
    mockFetch([...teamRoutes({ teams: [team({ taskKey: "VIDEOB" })] }), { path: api("/me"), body: me() }]);
    renderWithProviders(<TeamSettings teamSlug="video-production" section="general" />, { company: company() });
    expect(await screen.findByLabelText("Team name")).toHaveValue("Video Production");
    expect(screen.getByLabelText("Task abbreviation")).toHaveValue("VIDEOB");
    expect(screen.getByRole("link", { name: "Open Agents" })).toHaveAttribute("href", "/c/acme/teams/video-production/agents");
  });

  /** The lead writes the plan. Picking a name used to make that agent the lead at once, on each arrow key. */
  it("asks before it changes the lead, and Keep changes nothing", async () => {
    const lead = agent({ id: ids.cmo, name: "Casey Morgan" });
    const writer = agent({ id: ids.writer, name: "Wren Ito" });
    const calls = mockFetch([
      { path: api("/me"), body: me() },
      { path: api(`/companies/${ids.company}/routines`), body: { items: [] } },
      { method: "PATCH", path: api(`/companies/${ids.company}/teams/${team().id}`), body: (patch: { leadAgentId: string }) => team({ agentIds: [ids.cmo, ids.writer], leadAgentId: patch.leadAgentId }) },
      ...teamRoutes({ teams: [team({ agentIds: [ids.cmo, ids.writer], leadAgentId: ids.cmo })], agents: [lead, writer] }),
    ]);
    renderWithProviders(<TeamSettings teamSlug="video-production" section="general" />, { company: company() });
    const pick = async () => {
      await userEvent.click(await screen.findByRole("combobox", { name: "Lead" }));
      await userEvent.click(await screen.findByRole("option", { name: "Wren Ito" }));
    };
    await pick();
    const ask = screen.getByRole("group", { name: "Make Wren Ito the lead? The lead writes the plan and hands out the work." });
    expect(calls.some((call) => call.method === "PATCH")).toBe(false);
    await userEvent.click(within(ask).getByRole("button", { name: "Keep Casey Morgan" }));
    expect(screen.queryByRole("group")).toBeNull();
    expect(screen.getByRole("combobox", { name: "Lead" })).toHaveTextContent("Casey Morgan");
    await pick();
    await userEvent.click(within(screen.getByRole("group")).getByRole("button", { name: "Make lead" }));
    await waitFor(() => expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ leadAgentId: ids.writer }));
  });

  /** Pause stops work in progress. It asks once, on the row. Each Pause button names its function. */
  it("asks before it pauses a function", async () => {
    const calls = mockFetch([
      { path: api("/me"), body: me() },
      { path: api(`/companies/${ids.company}/routines`), body: { items: [] } },
      { method: "PATCH", path: api(`/companies/${ids.company}/business-functions/${functionIds.shorts}`), body: () => businessFunction({ status: "paused" }) },
      ...teamRoutes(),
    ]);
    renderWithProviders(<TeamSettings teamSlug="video-production" section="functions" />, { company: company() });
    await userEvent.click(await screen.findByRole("button", { name: "Pause Example channel" }));
    const ask = screen.getByRole("group", { name: "Pause Example channel? It starts no new work. Work in progress stops at its next step." });
    expect(calls.some((call) => call.method === "PATCH")).toBe(false);
    await userEvent.click(within(ask).getByRole("button", { name: "Keep it running" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Pause Example channel" })).toHaveFocus());
    await userEvent.click(screen.getByRole("button", { name: "Pause Example channel" }));
    await userEvent.click(within(screen.getByRole("group", { name: /^Pause Example channel/ })).getByRole("button", { name: "Pause" }));
    await waitFor(() => expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ status: "paused" }));
  });

  /** Testing is the trait hasArms. The PATCH replaces the traits as a whole set, so it sends all seven. */
  it("turns testing on for a function and sends the whole set of traits", async () => {
    const calls = mockFetch([
      { path: api("/me"), body: me() },
      { path: api(`/companies/${ids.company}/routines`), body: { items: [] } },
      { method: "PATCH", path: api(`/companies/${ids.company}/business-functions/${functionIds.shorts}`), body: () => businessFunction() },
      ...teamRoutes(),
    ]);
    renderWithProviders(<TeamSettings teamSlug="video-production" section="functions" />, { company: company() });
    const toggle = await screen.findByRole("switch", { name: "Testing for Example channel" });
    expect(toggle).not.toBeChecked();
    await userEvent.click(toggle);
    await waitFor(() => expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ traits: { ...businessFunction().traits, hasArms: true } }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Example channel now tests what it tries."));
  });

  it("says how many of the team's routines missed their time, and links each routine to its page", async () => {
    renderWith([routine({ late: true, lateSince: "2026-10-30T03:02:16.000Z" }), routine({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7fc9", name: "Studio reading" })]);
    expect(await screen.findByText("1 routine missed its time")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Studio reading/ })).toHaveAttribute("href", "/c/acme/routines/019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7fc9");
  });

  /** The list held every routine in the organization. Another team's routine is not this team's. */
  it("lists only the routines of the team's own functions", async () => {
    renderWith([routine(), routine({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7fd1", name: "Another team's report", businessFunctionId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7fd2" })]);
    expect(await screen.findByText("Daily start")).toBeInTheDocument();
    expect(screen.queryByText("Another team's report")).toBeNull();
  });

  /** UX fixes, Task 5: the team keeps the function's name until the person renames it here. */
  it("renames the team with the team's PATCH", async () => {
    const calls = mockFetch([
      { path: api("/me"), body: me() },
      { path: api(`/companies/${ids.company}/routines`), body: { items: [routine()] } },
      { method: "PATCH", path: api(`/companies/${ids.company}/teams/${team().id}`), body: (patch: { name: string }) => team({ name: patch.name }) },
      ...teamRoutes({ routines: [routine()] }),
    ]);
    renderWithProviders(<TeamSettings teamSlug="video-production" section="general" />, { company: company() });
    const field = await screen.findByLabelText("Team name");
    expect(field).toHaveValue("Video Production");
    const save = screen.getByRole("button", { name: "Rename the team" });
    expect(save).toBeDisabled();
    await userEvent.clear(field);
    await userEvent.type(field, "Sales enablement");
    await userEvent.click(save);
    await waitFor(() => expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ name: "Sales enablement" }));
  });

  /** Issue 1: the boss changes the team's slug beside its name. Saving moves the browser to the new address. */
  it("changes the team's slug, checks it as it is typed, and moves to the same page at the new address", async () => {
    globalThis.__hosTestPathname = "/c/acme/teams/video-production/settings/general";
    let saved = team();
    const calls = mockFetch([
      { path: api("/me"), body: me() },
      { path: api(`/companies/${ids.company}/routines`), body: { items: [routine()] } },
      {
        method: "PATCH",
        path: api(`/companies/${ids.company}/teams/${team().id}`),
        body: (patch: { slug: string }) => (saved = team({ slug: patch.slug, previousSlugs: ["video-production"], slugSetByHand: true })),
      },
      { path: api(`/companies/${ids.company}/teams`), body: () => ({ items: [saved] }) },
      ...teamRoutes({ routines: [routine()] }),
    ]);
    const { client } = renderWithProviders(<TeamSettings teamSlug="video-production" section="general" />, { company: company() });
    const field = await screen.findByLabelText("Team address");
    expect(field).toHaveValue("video-production");
    const save = screen.getByRole("button", { name: "Change the address" });
    expect(save).toBeDisabled();
    expect(screen.getByText(/Lowercase letters, digits and single hyphens, up to 64 characters/)).toBeInTheDocument();
    await userEvent.clear(field);
    await userEvent.type(field, "Video Studio");
    expect(screen.getByRole("alert")).toHaveTextContent("Use lowercase letters, digits and single hyphens, at least 2 characters.");
    expect(save).toBeDisabled();
    await userEvent.clear(field);
    await userEvent.type(field, "video-studio");
    expect(screen.getByText(/The team's pages open at \/c\/acme\/teams\/video-studio\./)).toBeInTheDocument();
    await userEvent.click(save);
    await waitFor(() => expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ slug: "video-studio" }));
    await waitFor(() => expect(useRouter().replace).toHaveBeenCalledWith("/c/acme/teams/video-studio/settings/general"));
    // The list the rail and the pages read holds the new slug before any refetch, so every link uses it.
    expect(client.getQueryData<{ items: { slug: string }[] }>(queryKeys.teams(ids.company))?.items[0]?.slug).toBe("video-studio");
    globalThis.__hosTestPathname = undefined;
  });

  /** Issue 1: a slug another team holds is refused, and the server's message is shown under the field. */
  it("shows the refusal of a slug another team holds under the field, and stays on the page", async () => {
    mockFetch([
      { path: api("/me"), body: me() },
      { path: api(`/companies/${ids.company}/routines`), body: { items: [routine()] } },
      { method: "PATCH", path: api(`/companies/${ids.company}/teams/${team().id}`), status: 409, body: apiError("conflict", "The team Growth uses the address growth. Pick another.", { field: "slug" }) },
      ...teamRoutes({ routines: [routine()] }),
    ]);
    renderWithProviders(<TeamSettings teamSlug="video-production" section="general" />, { company: company() });
    const field = await screen.findByLabelText("Team address");
    await userEvent.clear(field);
    await userEvent.type(field, "growth");
    await userEvent.click(screen.getByRole("button", { name: "Change the address" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The team Growth uses the address growth. Pick another.");
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(useRouter().replace).not.toHaveBeenCalled();
    // Typing again clears the refusal.
    await userEvent.type(field, "-desk");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("draws no such line when every routine is on time", async () => {
    renderWith([routine()]);
    expect(await screen.findByText("Daily start")).toBeInTheDocument();
    expect(screen.queryByText(/missed (its|their) time/)).toBeNull();
  });

  /** The delete plan of 2026-11-02, Task 7: the delete has its own page, and after it the page goes to Home. */
  it("deletes the team from its Delete page, goes to Home, and the team list no longer holds it", async () => {
    let deleted = false;
    const teamPath = api(`/companies/${ids.company}/teams/${team().id}`);
    const preview = { name: "Video Production", agents: 2, openTasks: 1, closedTasks: 0, routines: 1, measures: 3, rules: 0, documents: 0, toolsToOrganization: [] };
    mockFetch([
      { path: api("/me"), body: me() },
      { path: api(`/companies/${ids.company}/routines`), body: { items: [routine()] } },
      { path: `${teamPath}/removal`, body: preview },
      {
        method: "DELETE",
        path: teamPath,
        body: () => {
          deleted = true;
          return undefined;
        },
      },
      { path: api(`/companies/${ids.company}/teams`), body: () => ({ items: deleted ? [] : [team()] }) },
      ...teamRoutes({ routines: [routine()] }),
    ]);
    const { client } = renderWithProviders(<TeamSettings teamSlug="video-production" section="delete" />, { company: company() });
    const section = await screen.findByTestId("delete-section");
    await userEvent.click(within(section).getByRole("button", { name: "Delete this team" }));
    expect(await screen.findByText("3 measures are deleted.")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Type Video Production to confirm"), "Video Production");
    await userEvent.click(screen.getByRole("button", { name: "Delete Video Production" }));
    await waitFor(() => expect(useRouter().push).toHaveBeenCalledWith("/c/acme/overview"));
    // The sidebar reads this list, so it drops the team.
    await waitFor(() => expect(client.getQueryData<{ items: unknown[] }>(queryKeys.teams(ids.company))?.items).toEqual([]));
  });
});

describe("TeamSettings skills", () => {
  const writer = agent({ id: ids.writer, name: "Wren Ito" });
  const lead = agent({ id: ids.cmo, name: "Casey Morgan" });
  const ours = skill({
    id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f21",
    teamId: teamIds.video,
    slug: "writing-and-reviewing-a-video-script",
    currentVersion: 3,
    agentIds: [ids.cmo, ids.writer],
    agentCount: 2,
    lastChange: { author: { kind: "agent", id: ids.writer }, summary: "Hooks under five seconds kept more viewers", at: "2026-11-10T00:00:00.000Z" },
  });
  const theirs = skill({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f22", teamId: teamIds.marketing, slug: "other-team-skill" });
  const renderSkills = () => {
    const calls = mockFetch([
      { path: api("/me"), body: me() },
      { path: api(`/companies/${ids.company}/routines`), body: { items: [] } },
      // The server answers the skills of the team asked for. The other team's skill is here to prove the screen asks.
      { path: api(`/companies/${ids.company}/skills?teamId=${teamIds.video}`), body: { items: [ours] } },
      { path: api(`/companies/${ids.company}/skills`), body: { items: [ours, theirs] } },
      ...teamRoutes({ teams: [team({ agentIds: [ids.cmo, ids.writer], leadAgentId: ids.cmo })], agents: [lead, writer] }),
    ]);
    renderWithProviders(<TeamSettings teamSlug="video-production" section="skills" />, { company: company() });
    return calls;
  };

  it("lists only the skills of the team", async () => {
    renderSkills();
    const list = await screen.findByTestId("team-skills");
    expect(await within(list).findByText("writing-and-reviewing-a-video-script")).toBeInTheDocument();
    expect(within(list).queryByText("other-team-skill")).toBeNull();
  });

  it("shows the version, the agents that have each skill, and who changed it last with the reason", async () => {
    renderSkills();
    const row = await screen.findByTestId(`team-skill-${ours.id}`);
    expect(within(row).getByRole("link", { name: "writing-and-reviewing-a-video-script" })).toHaveAttribute("href", `/c/acme/skills/studio/${ours.id}`);
    expect(within(row).getByText("Version 3")).toBeInTheDocument();
    await waitFor(() => expect(within(row).getByTestId("team-skill-agents")).toHaveTextContent("Casey Morgan, Wren Ito"));
    expect(within(row).getByTestId("team-skill-change")).toHaveTextContent("Wren Ito: Hooks under five seconds kept more viewers");
  });
});

