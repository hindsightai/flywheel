import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { api, company, ids } from "@test/fixtures";
import { apiError, mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { SkillsPage } from "../../../src/components/skills/skills-page";
import { detail, entry, skill, skillId } from "../../../src/components/skills/test-fixtures";

const base = api(`/companies/${ids.company}`);
const routes = (items = [skill()], catalog = [entry()], extra: MockRoute[] = []): MockRoute[] => [
  ...extra,
  { path: `${base}/skills`, body: { items } },
  { path: `${base}/skills/catalog`, body: { items: catalog } },
  { path: new RegExp("/skills/catalog/[a-z-]+"), body: { entry: entry(), files: [{ path: "SKILL.md", body: "---\nname: starting-and-ending-a-task\ndescription: How work is done here.\n---\n\n# Operating principles\n\nFinish what you start.\n" }] } },
  { method: "POST" as const, path: `${base}/skills/install`, status: 201, body: detail() },
  { method: "POST" as const, path: `${base}/skills/install-catalog`, status: 200, body: { items: [skill()] } },
  { method: "POST" as const, path: `${base}/skills/${skillId}/install-update`, status: 200, body: detail() },
  { method: "PATCH" as const, path: `${base}/skills/${skillId}`, status: 200, body: skill({ enabled: false }) },
  { method: "PUT" as const, path: `${base}/skills/${skillId}/star`, status: 200, body: skill({ starred: true, starCount: 4 }) },
];

describe("SkillsPage", () => {
  /** "Given to 25 agents" is the line that matters: a skill nobody has is a document, and the card has to say which. */
  it("shows each skill with how many agents have it, its origin and its stars", async () => {
    mockFetch(routes());
    renderWithProviders(<SkillsPage />, { company: company() });
    const card = await screen.findByTestId(`skill-${skillId}`);
    expect(within(card).getByText("asking-for-and-doing-a-review")).toBeInTheDocument();
    expect(within(card).getByTestId("skill-agents")).toHaveTextContent("Given to 25 agents");
    expect(within(card).getByText("Shipped")).toBeInTheDocument();
    expect(within(card).getByText("3 stars")).toBeInTheDocument();
  });

  /** Every card on a live company read "0 stars". A number nobody has set is not a reading (78). */
  it("shows no star count until somebody has starred it, and keeps the control", async () => {
    mockFetch(routes([skill({ starCount: 0, starred: false })]));
    renderWithProviders(<SkillsPage />, { company: company() });
    const card = await screen.findByTestId(`skill-${skillId}`);
    expect(within(card).queryByText("0 stars")).toBeNull();
    // The mark is still the button that stars it.
    expect(within(card).getByRole("button", { name: "Star" })).toBeInTheDocument();
  });

  it("says a skill nobody has is given to nobody", async () => {
    mockFetch(routes([skill({ agentCount: 0 })]));
    renderWithProviders(<SkillsPage />, { company: company() });
    expect(await screen.findByTestId("skill-agents")).toHaveTextContent("Given to nobody");
  });

  it("offers to install the shipped set when there are none", async () => {
    const calls = mockFetch(routes([]));
    renderWithProviders(<SkillsPage />, { company: company() });
    await userEvent.click(await screen.findByRole("button", { name: "Install the shipped set" }));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/install-catalog"))).toBe(true));
  });

  it("marks an update and installs it from the card", async () => {
    const calls = mockFetch(routes([skill({ updateAvailable: true })]));
    renderWithProviders(<SkillsPage />, { company: company() });
    const card = await screen.findByTestId(`skill-${skillId}`);
    expect(within(card).getByText("Update available")).toBeInTheDocument();
    await userEvent.click(within(card).getByRole("button", { name: "Update" }));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/install-update"))).toBe(true));
  });

  it("marks a shipped skill that was changed here", async () => {
    mockFetch(routes([skill({ edited: true })]));
    renderWithProviders(<SkillsPage />, { company: company() });
    const card = await screen.findByTestId(`skill-${skillId}`);
    expect(within(card).getByText("Changed here")).toBeInTheDocument();
  });

  /** Every agent reads a built-in skill. The card says so, and it has no switch. */
  it("marks a built-in skill, says who reads it, and has no switch for it", async () => {
    mockFetch(routes([skill({ builtIn: true, agentCount: 0 })]));
    renderWithProviders(<SkillsPage />, { company: company() });
    const card = await screen.findByTestId(`skill-${skillId}`);
    expect(within(card).getByText("Built in")).toBeInTheDocument();
    expect(within(card).getByTestId("skill-agents")).toHaveTextContent("Every agent reads it");
    expect(within(card).queryByRole("switch")).toBeNull();
  });

  /** A changed copy does not get what a new version of Hindsight OS adds. The person sees both marks, and can take the shipped version. */
  it("shows a changed built-in skill with both marks and the update", async () => {
    mockFetch(routes([skill({ builtIn: true, edited: true, updateAvailable: true })]));
    renderWithProviders(<SkillsPage />, { company: company() });
    const card = await screen.findByTestId(`skill-${skillId}`);
    expect(within(card).getByText("Built in")).toBeInTheDocument();
    expect(within(card).getByText("Changed here")).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Update" })).toBeInTheDocument();
  });

  it("keeps the switch for a skill that is not built in", async () => {
    mockFetch(routes([skill({ builtIn: false })]));
    renderWithProviders(<SkillsPage />, { company: company() });
    expect(within(await screen.findByTestId(`skill-${skillId}`)).getByRole("switch")).toBeInTheDocument();
  });

  it("offers no update on a skill that is current", async () => {
    mockFetch(routes());
    renderWithProviders(<SkillsPage />, { company: company() });
    await screen.findByTestId(`skill-${skillId}`);
    expect(screen.queryByRole("button", { name: "Update" })).toBeNull();
  });

  it("turns a skill off from the card, sending only that", async () => {
    const calls = mockFetch(routes());
    renderWithProviders(<SkillsPage />, { company: company() });
    const card = await screen.findByTestId(`skill-${skillId}`);
    await userEvent.click(within(card).getByLabelText("Off"));
    await waitFor(() => expect(calls.some((call) => call.method === "PATCH")).toBe(true));
    expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ enabled: false });
  });

  it("shows the refusal of the server when a stage uses the skill, and leaves the skill on", async () => {
    const refusal = 'The stage "Draft" uses this skill. Give the stage another skill, or none. Then turn it off.';
    mockFetch([{ method: "PATCH" as const, path: `${base}/skills/${skillId}`, status: 409, body: apiError("skill_of_a_stage", refusal) }, ...routes()]);
    renderWithProviders(<SkillsPage />, { company: company() });
    const card = await screen.findByTestId(`skill-${skillId}`);
    await userEvent.click(within(card).getByLabelText("Off"));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(refusal, undefined));
    expect(within(await screen.findByTestId(`skill-${skillId}`)).getByLabelText("Off")).toBeChecked();
  });

  it("stars from the card", async () => {
    const calls = mockFetch(routes());
    renderWithProviders(<SkillsPage />, { company: company() });
    await userEvent.click(await screen.findByRole("button", { name: "Star" }));
    await waitFor(() => expect(calls.some((call) => call.method === "PUT" && call.url.endsWith("/star"))).toBe(true));
  });

  /**
   * The default order is most agents first, because "which of these is the company actually running on" is
   * the question the page is opened for. The data here disagrees between the two orders on purpose: a set
   * where name order and agent order coincide would prove neither.
   */
  it("sorts by most agents by default and by name on request", async () => {
    mockFetch(routes([skill({ id: ids.task1, slug: "alpha", agentCount: 1 }), skill({ slug: "zeta", agentCount: 9 })]));
    renderWithProviders(<SkillsPage />, { company: company() });
    await screen.findByText("alpha");
    const order = () => screen.getAllByRole("link", { name: /^(alpha|zeta)$/ }).map((link) => link.textContent);
    expect(order()).toEqual(["zeta", "alpha"]);
    await userEvent.click(screen.getByRole("button", { name: "Name" }));
    expect(order()).toEqual(["alpha", "zeta"]);
  });

  describe("Discover", () => {
    it("lists what could be installed, and reads an entry before installing it", async () => {
      const calls = mockFetch(routes([], [entry(), entry({ slug: "asking-for-and-doing-a-review", installed: true })]));
      renderWithProviders(<SkillsPage tab="discover" />, { company: company() });
      const card = await screen.findByTestId("catalog-starting-and-ending-a-task");
      expect(within(card).getByText("Shipped")).toBeInTheDocument();
      await userEvent.click(within(card).getByRole("button", { name: "Read it first" }));
      expect(await screen.findByTestId("catalog-preview")).toHaveTextContent("Finish what you start.");
      await userEvent.click(within(card).getByRole("button", { name: "Install" }));
      await waitFor(() => expect(calls.some((call) => call.url.endsWith("/skills/install"))).toBe(true));
      expect(calls.find((call) => call.url.endsWith("/skills/install"))?.body).toEqual({ slug: "starting-and-ending-a-task", sourceId: null, agentIds: [] });
    });

    /** An installed entry says so and offers no second install. */
    it("offers no install on an entry that is already installed", async () => {
      mockFetch(routes([], [entry({ slug: "asking-for-and-doing-a-review", installed: true })]));
      renderWithProviders(<SkillsPage tab="discover" />, { company: company() });
      const card = await screen.findByTestId("catalog-asking-for-and-doing-a-review");
      expect(within(card).getByText("Installed")).toBeInTheDocument();
      expect(within(card).queryByRole("button", { name: "Install" })).toBeNull();
    });

    it("names the source an entry comes from", async () => {
      mockFetch(routes([], [entry({ slug: "answering-a-chat-message", sourceId: ids.task2, sourceName: "Team skills" })]));
      renderWithProviders(<SkillsPage tab="discover" />, { company: company() });
      expect(within(await screen.findByTestId("catalog-answering-a-chat-message")).getByText("Team skills")).toBeInTheDocument();
    });
  });

  /** Each team owns its skills. Two teams can each have a skill of one slug, so the page groups them by team. */
  it("groups the skills by team, with the organization skills last", async () => {
    const video = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f01";
    const marketing = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f02";
    const at = "2026-10-22T00:00:00.000Z";
    const team = (id: string, name: string, slug: string) => ({ id, companyId: ids.company, name, slug, leadAgentId: null, leadAgentName: null, agentIds: [], createdAt: at, updatedAt: at });
    const items = [
      skill({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f31", teamId: video, slug: "writing-and-reviewing-a-video-script" }),
      skill({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f32", teamId: marketing, slug: "writing-and-reviewing-a-video-script" }),
      skill({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f33", teamId: null, slug: "asking-for-and-doing-a-review" }),
    ];
    mockFetch(routes(items, [entry()], [{ path: `${base}/teams`, body: { items: [team(video, "Video Production", "video-production"), team(marketing, "Marketing", "marketing")] } }]));
    renderWithProviders(<SkillsPage />, { company: company() });
    const groups = await screen.findAllByTestId(/^skill-group-/);
    await waitFor(() => expect(screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual(["Marketing", "Video Production", "Organization skills"]));
    expect(groups).toHaveLength(3);
    expect(within(screen.getByTestId(`skill-group-${video}`)).getByText("writing-and-reviewing-a-video-script")).toBeInTheDocument();
    expect(within(screen.getByTestId(`skill-group-${marketing}`)).getByText("writing-and-reviewing-a-video-script")).toBeInTheDocument();
    expect(within(screen.getByTestId("skill-group-organization")).getByText("asking-for-and-doing-a-review")).toBeInTheDocument();
  });
});
