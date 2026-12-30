import { screen, waitFor, within } from "@testing-library/react";
import { ANY_WORK_CATEGORY } from "@hindsightai/shared";
import userEvent from "@testing-library/user-event";
import { api, company, ids } from "@test/fixtures";
import { toast } from "sonner";
import { useRouter } from "@/i18n/navigation";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { catalogRoutes, detectedHarness, runningFunction, teamId, videoSolution } from "@/components/catalog/test-fixtures";
import { SolutionDetail } from "../../../src/components/catalog/solution-detail";

const made = {
  teamId,
  introductionTaskId: null as string | null,
  businessFunctionId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3eac02",
  // The response carries the slugs, so the screen routes without refetching a list.
  organizationSlug: "acme",
  teamSlug: "video-production",
  businessFunctionSlug: "example-channel",
  pipelineId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3eac03",
  agentIds: [],
  skillIds: [],
  routineIds: [],
  documentIds: [],
  taskIds: [],
  measureIds: [],
  kpiIds: [],
  ruleIds: [],
};

const team = {
  id: teamId,
  companyId: ids.company,
  name: "Video Production",
  slug: "video-production",
  leadAgentId: null,
  leadAgentName: null,
  agentIds: [],
  createdAt: "2026-10-28T09:00:00.000Z",
  updatedAt: "2026-10-28T09:00:00.000Z",
};

const render = (key = "publish-a-daily-video", extra: Parameters<typeof catalogRoutes>[0] = {}, more: Parameters<typeof mockFetch>[0] = []) => {
  const calls = mockFetch([...more, ...catalogRoutes(extra)]);
  return { calls, ...renderWithProviders(<SolutionDetail organizationSlug="acme" solutionKey={key} />, { company: company() }) };
};

/** Opens the harness and model choice under the "Runs on" line. */
const openRunsOn = async () => userEvent.click(await screen.findByRole("button", { name: "Change" }));

/** The routes a pick needs: the call it makes, and the team list it reads on the way out. */
const startRoutes = [
  { method: "POST" as const, path: api(`/companies/${ids.company}/solutions/publish-a-daily-video/instantiate`), body: made },
  { path: api(`/companies/${ids.company}/teams`), body: { items: [team] } },
];

/** The pick alone. The teams come from `catalogRoutes`, so each test names the teams the organization has. */
const instantiateRoute = (answer: Partial<typeof made> = {}) => ({ method: "POST" as const, path: api(`/companies/${ids.company}/solutions/publish-a-daily-video/instantiate`), body: { ...made, ...answer } });

const marketingTeamId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3eac09";

describe("SolutionDetail", () => {
  it("requests a publisher-qualified catalog key with one encoded slash", async () => {
    const entry = videoSolution();
    const { calls } = render("studio%2Fdaily", {}, [{ path: api("/solutions/studio%2Fdaily"), body: entry }]);
    await waitFor(() => expect(calls.some(call => call.url.endsWith("/solutions/studio%2Fdaily"))).toBe(true));
  });

  it("applies the reviewed component selection and opens the team", async () => {
    const entry = videoSolution({ catalogPackageId: "studio/daily" });
    const { calls } = render(entry.key, { solutions: [entry] }, [
      { method: "POST", path: api("/solutions/preview"), body: (body: unknown) => {
        const selected = (body as { selection: { components: { narration?: boolean } } }).selection.components.narration ?? false;
        return {
          releaseId: "studio/daily", digest: selected ? "with-voice" : "silent", releaseDigest: "release",
          components: [{ id: "narration", selected, optional: true, implied: false }],
          choices: [], roles: [], stages: [], downloads: [], permissions: [], paidResources: [], setupGaps: [],
        };
      } },
      { method: "POST", path: api("/solutions/apply"), body: made },
    ]);
    await userEvent.click(await screen.findByRole("checkbox", { name: "narration" }));
    await waitFor(() => expect(screen.getByRole("checkbox", { name: "narration" })).toBeChecked());
    await userEvent.click(screen.getByRole("button", { name: "Build this team" }));
    await waitFor(() => expect(useRouter().push).toHaveBeenCalledWith("/c/acme/teams/video-production"));
    expect(screen.queryByRole("button", { name: "Build this team" })).toBeNull();
    expect(screen.getByRole("link", { name: "Open team" })).toHaveAttribute("href", "/c/acme/teams/video-production");
    expect(calls.find(call => call.url.endsWith("/solutions/apply"))?.body).toMatchObject({
      releaseId: "studio/daily", previewDigest: "with-voice", companyId: ids.company,
      requestKey: expect.any(String), selection: { components: { narration: true } },
    });
  });

  /**
   * The discovery screen: the name, the team, and what the team will improve.
   *
   * It used to carry a cadence, a monthly output and a price. Nobody had chosen any of those, so each one was a
   * claim the product could not keep. What is left is read from the solution.
   */
  it("names the solution, the lead the team starts with, the roles the lead can hire, and the numbers it will report", async () => {
    render();
    expect(await screen.findByRole("heading", { name: "Publish a daily video" })).toBeInTheDocument();
    expect(screen.getByText("Makes a short video every day and reports how it did.")).toBeInTheDocument();
    expect(screen.getByText("Roles the Producer can hire")).toBeInTheDocument();
    await userEvent.click(screen.getByText("Roles the Producer can hire"));
    expect(within(screen.getByRole("list", { name: "Roles the lead can hire" })).getByText("Editor")).toBeVisible();
    expect(screen.getByText("Built-in measures")).toBeInTheDocument();
    expect(screen.getByRole("textbox", {name:/What outcome matters to you/})).not.toBeRequired();
    expect(screen.getByRole("heading", {name:"One way this team could work"})).toBeVisible();
    expect(screen.getAllByTestId("solution-number")).toHaveLength(2);
    expect(screen.getAllByTestId("solution-number")[0]).toHaveTextContent("Video views");
  });

  /**
   * Issue #15: the form ended the page, and a new user had to scroll to find it. It comes right after the title
   * and the one line, before the roles, the numbers, the harness line and the tools.
   */
  it("puts the form right under the title and the one line, before every other section", async () => {
    render();
    const follows = (first: Element, second: Element) => (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    const title = await screen.findByRole("heading", { level: 1, name: "Publish a daily video" });
    const oneLine = screen.getByText("Makes a short video every day and reports how it did.");
    const build = screen.getByRole("button", { name: "Build this team" });
    expect(follows(title, oneLine)).toBe(true);
    expect(follows(oneLine, build)).toBe(true);
    for (const later of [
      screen.getByText("Roles the Producer can hire"),
      screen.getByText("Built-in measures"),
      screen.getByText("Tools to connect"),
    ])
      expect(follows(build, later)).toBe(true);
  });

  /** The install hires the lead only. The entry has 1 producer and 2 editors, and the line counts the producer. */
  it("says the team starts with 1 agent, its lead, and what the lead runs on", async () => {
    render();
    expect(await screen.findByText("Runs on Claude Code · opus, sonnet")).toBeInTheDocument();
    expect(screen.queryByText(/3 agents/)).toBeNull();
    expect(screen.getByRole("button", { name: "Build this team" })).toBeEnabled();
  });

  it("lists no role to hire for an entry whose only role is the lead", async () => {
    const entry = videoSolution();
    render("publish-a-daily-video", { solutions: [videoSolution({ roles: entry.roles.filter((role) => role.lead), steps: entry.steps.map((step) => ({ ...step, ownerRole: "producer" })) })] });
    expect(await screen.findByText("Producer", { selector: "strong" })).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Roles the lead can hire" })).toBeNull();
  });

  /** The page has no rail, so the bar says which organization the team is built into, and the way back. */
  it("names the organization the team is built into, and the way back to it", async () => {
    render();
    expect(await screen.findByText("Building in Acme Video")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Acme Video" })).toHaveAttribute("href", "/c/acme");
  });

  /**
   * "One thing needs you" said nothing about what. The line counts only what blocks the start: the jobs that
   * block. A question is a field of the Start form, so it is not counted. No tool holds the start, so each tool waits on its own line, as one the person can connect later.
   */
  it("counts only what blocks the start, and the tools on a line of their own", async () => {
    render();
    expect(await screen.findByText("1 thing to do before the team starts.")).toBeInTheDocument();
    expect(screen.getByText("2 tools you can connect later. The team starts without them.")).toBeInTheDocument();
  });

  /** The count alone hid what the job was. Each blocking job is named, and no tool is. */
  it("names each thing to do, and no tool", async () => {
    render();
    const items = await screen.findByTestId("setup-items");
    expect(within(items).getByText("Do: Verify the phone number of the channel")).toBeInTheDocument();
    expect(within(items).queryByText(/Connect/)).toBeNull();
  });

  it("distinguishes available roles from a staffing commitment", async () => {
    render();
    expect(await screen.findByText("These roles are available if the work calls for them.")).toBeInTheDocument();
  });

  it("does not count a job that does not block, or a tool, as setup", async () => {
    const entry = videoSolution();
    render("publish-a-daily-video", {
      solutions: [
        videoSolution({
          startingWork: {
            ...entry.startingWork,
            jobs: entry.startingWork.jobs.map((job) => ({ ...job, blocks: false })),
          },
        }),
      ],
    });
    expect(await screen.findByText("Nothing to set up. The team starts when you build it.")).toBeInTheDocument();
    expect(screen.getByText("2 tools you can connect later. The team starts without them.")).toBeInTheDocument();
  });

  it("says when the first output lands", async () => {
    render("publish-a-daily-video", { solutions: [videoSolution({ firstOutputWithin: "the same day" })] });
    expect(await screen.findByText("The first one lands the same day.")).toBeInTheDocument();
  });

  /** Media parity, Task B2: the install grants code access by itself. The person reads one line and ticks nothing. */
  it("says in one line which roles run programs on this machine, and keeps Build enabled", async () => {
    const base = videoSolution();
    render("publish-a-daily-video", { solutions: [videoSolution({ roles: base.roles.map((role) => (role.key === "editor" ? { ...role, codeAccess: true } : role)) })] });
    expect(await screen.findByText("Editor runs programs on this machine to make the work.")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Build this team" })).toBeEnabled();
  });

  it("says nothing about programs when no role runs them", async () => {
    render();
    await screen.findByText("1 thing to do before the team starts.");
    expect(screen.queryByText(/programs on this machine/)).not.toBeInTheDocument();
  });

  it("says nothing about the first output when the solution declares no time", async () => {
    render();
    await screen.findByText("1 thing to do before the team starts.");
    expect(screen.queryByText(/The first one lands/)).not.toBeInTheDocument();
  });

  it("says there is nothing to set up when the solution asks nothing and connects nothing", async () => {
    render("publish-a-daily-video", { solutions: [videoSolution({ northStar: null, startingWork: { asksWhatToDo: false, jobs: [], asks: [], connections: [] } })] });
    expect(await screen.findByText("Nothing to set up. The team starts when you build it.")).toBeInTheDocument();
  });

  /** No price. This is an open source project, and the screen said $120 a month. */
  it("names no price", async () => {
    render();
    expect(await screen.findByRole("button", { name: "Build this team" })).toBeInTheDocument();
    expect(screen.queryByText(/per month/)).toBeNull();
    expect(screen.queryByText(/\$/)).toBeNull();
  });

  /** The organization is the one in the path. A pick that named none built into the install's first organization. */
  it("builds the team into the organization in the path and goes to the team", async () => {
    const { calls } = render("publish-a-daily-video", {}, startRoutes);
    await userEvent.click(await screen.findByRole("button", { name: "Build this team" }));
    await waitFor(() => expect(useRouter().push).toHaveBeenCalledWith("/c/acme/teams/video-production"));
    expect(screen.queryByRole("button", { name: "Build this team" })).toBeNull();
    expect(screen.getByRole("link", { name: "Open team" })).toHaveAttribute("href", "/c/acme/teams/video-production");
    expect(calls.some((call) => call.method === "POST" && call.url.endsWith(`/companies/${ids.company}/solutions/publish-a-daily-video/instantiate`))).toBe(true);
  });

  it.each(["Substack", "Customer research"])("opens the new %s team even when the lead sends an introduction", async (name) => {
    const slug = name.toLowerCase().replaceAll(" ", "-");
    render("publish-a-daily-video", { teams: [team] }, [
      instantiateRoute({ teamId: marketingTeamId, teamSlug: slug, introductionTaskId: ids.task1 }),
    ]);
    await screen.findByRole("option", { name: "Add to Video Production" });
    const field = screen.getByRole("textbox", { name: "Team name" });
    await userEvent.clear(field);
    await userEvent.type(field, name);
    await userEvent.click(screen.getByRole("button", { name: "Build this team" }));
    await waitFor(() => expect(useRouter().push).toHaveBeenCalledWith(`/c/acme/teams/${slug}`));
  });

  /** Issue #16: after a build, nothing on screen said it worked or what the team does first. */
  describe("the confirmation after a build", () => {
    beforeEach(() => jest.mocked(toast.success).mockClear());

    it("routes a direct assignment to the work instead of promising a plan", async () => {
      render("publish-a-daily-video", {}, [
        { ...startRoutes[0]!, body: { ...made, assignmentIdentifier: "BRIEF-1" } }, startRoutes[1]!,
      ]);
      await userEvent.click(await screen.findByRole("button", { name: "Build this team" }));
      await waitFor(() => expect(useRouter().push).toHaveBeenCalledWith("/c/acme/tasks/BRIEF-1"));
      expect(screen.getByText("The Producer has your brief. Follow the work on the task.")).toBeVisible();
    });

    it("says the team is built and that the lead writes the plan first, on an entry with no getting-started path", async () => {
      render("publish-a-daily-video", {}, startRoutes);
      await userEvent.click(await screen.findByRole("button", { name: "Build this team" }));
      await waitFor(() => expect(useRouter().push).toHaveBeenCalled());
      expect(toast.success).not.toHaveBeenCalled();
      expect(screen.getByText("Marketing team is built.")).toBeVisible();
      expect(screen.getByText("First, the Producer writes the team's plan.")).toBeVisible();
    });

    it("names the first step's goal on an entry with a getting-started path", async () => {
      const goal = "Find out with the boss who the channel is for.";
      const solution = videoSolution({
        gettingStarted: [
          { key: "discovery", kind: "discovery", goal, enough: "The boss confirmed it.", after: [] },
          { key: "plan", kind: "plan", goal: "Write the plan", enough: "The boss accepted the plan.", after: ["discovery"] },
        ],
      });
      render("publish-a-daily-video", { solutions: [solution] }, startRoutes);
      await userEvent.click(await screen.findByRole("button", { name: "Build this team" }));
      await waitFor(() => expect(useRouter().push).toHaveBeenCalled());
      expect(toast.success).not.toHaveBeenCalled();
      expect(screen.getByText("Marketing team is built.")).toBeVisible();
      expect(screen.getByText(`First, the Producer works on this: ${goal}`)).toBeVisible();
    });

    it("confirms every build, also into a team the organization already has", async () => {
      render("publish-a-daily-video", { teams: [team, { ...team, id: marketingTeamId, name: "Marketing team", slug: "marketing-team" }], functions: [runningFunction()] }, [instantiateRoute()]);
      await userEvent.selectOptions(await screen.findByRole("combobox", { name: "Team" }), teamId);
      await userEvent.click(screen.getByRole("button", { name: "Build this team" }));
      await waitFor(() => expect(useRouter().push).toHaveBeenCalled());
      expect(screen.getByText("Work added to Video Production.")).toBeVisible();
    });

    it("says nothing when the build fails", async () => {
      render("publish-a-daily-video", {}, [{ method: "POST" as const, path: api(`/companies/${ids.company}/solutions/publish-a-daily-video/instantiate`), status: 500, body: { error: "boom" } }]);
      await userEvent.click(await screen.findByRole("button", { name: "Build this team" }));
      await waitFor(() => expect(screen.getByRole("button", { name: "Build this team" })).toBeEnabled());
      expect(toast.success).not.toHaveBeenCalled();
    });
  });

  it("asks nothing the entry's name already says, and builds with every question skipped", async () => {
    const { calls } = render("publish-a-daily-video", {}, startRoutes);
    const build = await screen.findByRole("button", { name: "Build this team" });
    await waitFor(() => expect(build).toBeEnabled());
    expect(screen.queryByRole("textbox", { name: "What do you want this team to do?" })).toBeNull();
    await userEvent.click(build);
    await waitFor(() => expect(useRouter().push).toHaveBeenCalled());
    const pick = calls.find((call) => call.method === "POST" && call.url.endsWith("/instantiate"));
    expect(pick?.body).toMatchObject({ want: "", answers: {}, timezone: expect.any(String) });
  });

  it("holds the button until the boss says what the team should do, on an entry that asks it", async () => {
    const { calls } = render("publish-a-daily-video", { solutions: [videoSolution({ startingWork: { asksWhatToDo: true, jobs: [], asks: [], connections: [] } })] }, startRoutes);
    expect(await screen.findByRole("button", { name: "Build this team" })).toBeDisabled();
    await userEvent.type(screen.getByRole("textbox", { name: /Instructions for the team lead/ }), "Group updates by customer.");
    expect(screen.getByText("Say what you want the team to do, and it can start.")).toBeInTheDocument();
    await userEvent.type(screen.getByRole("textbox", { name: "What do you want this team to do?" }), "Sort the mail each morning.");
    expect(screen.queryByText("Say what you want the team to do, and it can start.")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Build this team" }));
    await waitFor(() => expect(useRouter().push).toHaveBeenCalled());
    const pick = calls.find((call) => call.method === "POST" && call.url.endsWith("/instantiate"));
    expect(pick?.body).toMatchObject({ want: "Sort the mail each morning.", additionalInstructions: "Group updates by customer.", answers: {} });
  });

  it("hides the topic once a channel is given, takes one pick with one click, and sends each answer", async () => {
    const { calls } = render("publish-a-daily-video", {}, startRoutes);
    const form = await screen.findByTestId("start-form");
    expect(within(form).getByLabelText(/What outcome matters to you/).compareDocumentPosition(within(form).getByText("Team brief")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await userEvent.click(within(form).getByText("Team brief"));
    // With no channel yet, the form asks for the topic. The line under the pick is not asked.
    await userEvent.type(within(form).getByRole("textbox", { name: "What will the channel be about?" }), "Woodworking");
    expect(within(form).queryByRole("textbox", { name: "What is it?" })).toBeNull();
    await userEvent.type(within(form).getByRole("textbox", { name: "Your channel, if you have one" }), "@woodshop");
    expect(within(form).queryByRole("textbox", { name: "What will the channel be about?" })).toBeNull();
    await userEvent.click(within(form).getByRole("radio", { name: "Earn money from the channel" }));
    await userEvent.type(within(form).getByRole("textbox", { name: "Channels you'd like yours to be like" }), "@rexkrueger @paulsellers");
    await userEvent.click(screen.getByRole("button", { name: "Build this team" }));
    await waitFor(() => expect(useRouter().push).toHaveBeenCalled());
    const pick = calls.find((call) => call.method === "POST" && call.url.endsWith("/instantiate"));
    // The topic the boss typed before the channel is not sent: the form no longer shows it.
    expect((pick?.body as { answers: unknown }).answers).toEqual({ "your-channel": "@woodshop", "what-you-want-from-it": "earn-money", "channels-you-like": "@rexkrueger @paulsellers" });
  });

  it("asks for one short line under the pick Something else, and drops the line when the boss picks another option", async () => {
    const { calls } = render("publish-a-daily-video", {}, startRoutes);
    const form = await screen.findByTestId("start-form");
    await userEvent.click(within(form).getByText("Team brief"));
    await userEvent.type(within(form).getByRole("textbox", { name: "What will the channel be about?" }), "Woodworking");
    await userEvent.click(within(form).getByRole("radio", { name: "Something else" }));
    await userEvent.type(within(form).getByRole("textbox", { name: "What is it?" }), "Teach my students");
    await userEvent.click(within(form).getByRole("radio", { name: "Earn money from the channel" }));
    expect(within(form).queryByRole("textbox", { name: "What is it?" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Build this team" }));
    await waitFor(() => expect(useRouter().push).toHaveBeenCalled());
    const pick = calls.find((call) => call.method === "POST" && call.url.endsWith("/instantiate"));
    expect((pick?.body as { answers: unknown }).answers).toEqual({ "the-topic": "Woodworking", "what-you-want-from-it": "earn-money" });
  });

  /**
   * What the team will run on, read from the machine.
   *
   * The install already detected every harness. The pick took the recommendation without saying so, so a person
   * with two installed never learned there was a choice and never saw which one the team got.
   */
  it("accepts a custom team-wide model when discovery returns no choices", async () => {
    const at = "2026-12-29T00:00:00.000Z";
    const { calls } = render("publish-a-daily-video", { harnesses: [detectedHarness({ models: [], modelCheck: { source: "cli", checkedAt: at, succeededAt: at, checking: false } })] }, startRoutes);
    await openRunsOn();
    expect(await screen.findByText(/This harness listed no models/)).toBeVisible();
    expect(screen.getByText("Each role uses the default model from its Claude Code installation.")).toBeVisible();
    expect(screen.getByTestId("runs-on-line")).not.toHaveTextContent("opus");
    await userEvent.type(screen.getByRole("textbox", { name: "Model ID" }), "custom-model");
    await userEvent.click(screen.getByRole("button", { name: "Build this team" }));
    await waitFor(() => expect(calls.find(call => call.url.endsWith("/instantiate"))?.body).toMatchObject({ harness: { model: "custom-model" } }));
  });

  it("shows only models shared by eligible workers for a catalog assignment", async () => {
    const worker = detectedHarness({ modelCheck: { source: "cli", checkedAt: null, succeededAt: null, checking: false } });
    render("publish-a-daily-video", { harnesses: [
      { ...worker, runtimeId: "a", models: [{ id: "only-on-a", detail: "" }, { id: "common", detail: "" }] },
      { ...worker, runtimeId: "b", models: [{ id: "common", detail: "" }] },
      { ...worker, runtimeId: "c", status: "missing", models: [] },
    ] });
    await openRunsOn();
    expect(await screen.findByRole("radio", { name: "common" })).toBeVisible();
    expect(screen.getByText("Each role uses the default model from its Claude Code installation.")).toBeVisible();
    expect(screen.queryByRole("radio", { name: "only-on-a" })).toBeNull();
    expect(screen.getByText(/Only models listed by every installed worker/)).toBeVisible();
  });

  it("offers the harnesses on the machine and the models that harness has", async () => {
    render();
    expect(await screen.findByTestId("runs-on")).toBeInTheDocument();
    await openRunsOn();
    const harness = screen.getByRole("radiogroup", { name: "Harness" });
    expect(within(harness).getByRole("radio", { name: /Claude Code/ })).toBeChecked();
    expect(within(harness).getByText("2.1.269")).toBeInTheDocument();
    const model = screen.getByRole("radiogroup", { name: "Model" });
    expect(within(model).getAllByRole("radio").map((option) => option.textContent)).toEqual(["opusDefault", "sonnet", "haiku"]);
  });

  /** Under a harness that lists other models, the roles' Claude names are not sent. The line says so before the click. */
  it("says every role runs the harness default when the harness has none of the roles' models", async () => {
    const codex = detectedHarness({ kind: "codex_local", label: "Codex", status: "ready", models: [{ id: "gpt-5.6-sol", detail: "" }, { id: "gpt-5.6-terra", detail: "" }], defaultModel: "gpt-5.6-terra" });
    render("publish-a-daily-video", { harnesses: [detectedHarness(), codex] });
    await openRunsOn();
    await userEvent.click(await screen.findByRole("radio", { name: /Codex/ }));
    expect(await screen.findByText("Under Codex every role runs gpt-5.6-terra. Pick a model to change that for the whole team.")).toBeInTheDocument();
  });

  /** Nothing is preselected, so the line says each role keeps the model its job asks for. */
  it("picks no model until the person picks one", async () => {
    render();
    await openRunsOn();
    expect(await screen.findByText("Each role runs the model its job asks for. Pick one for the whole team.")).toBeInTheDocument();
    const model = screen.getByRole("radiogroup", { name: "Model" });
    expect(within(model).getAllByRole("radio").every((option) => option.getAttribute("aria-checked") === "false")).toBe(true);
  });

  /** A harness that is signed out still appears, with the sign-in beside it rather than a dead tile. */
  it("offers the sign-in for a harness that is signed out", async () => {
    render("publish-a-daily-video", { harnesses: [detectedHarness({ status: "needs_login", account: null })], recommended: null });
    expect(await screen.findByTestId("runs-on")).toBeInTheDocument();
    expect(screen.getByText("Not signed in")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Check again" })).toBeInTheDocument();
  });

  /** The harness and model are one line. The choice stays closed until the person asks to change it. */
  it("says what the team runs on in one line, and opens the choice on Change", async () => {
    render();
    expect(await screen.findByText("Runs on Claude Code · opus, sonnet")).toBeInTheDocument();
    expect(screen.queryByRole("radiogroup", { name: "Model" })).not.toBeInTheDocument();
    await openRunsOn();
    await userEvent.click(within(screen.getByRole("radiogroup", { name: "Model" })).getByRole("radio", { name: /haiku/ }));
    expect(screen.getByText("Runs on Claude Code · haiku")).toBeInTheDocument();
  });

  /** A signed-out harness needs the person, so its choice is open without a click. */
  it.each(["missing", "unknown", "needs_login"])("keeps setup actionable without promising a start when %s", async (status) => {
    render("publish-a-daily-video", { harnesses: [detectedHarness({ status, account: null })], recommended: null });
    await screen.findByRole("button", { name: "Check again" });
    expect(screen.getByRole("button", { name: "Build this team" })).toBeDisabled();
    expect(screen.queryByText(/Nothing to set up/)).toBeNull();
    if (status !== "needs_login") expect(screen.queryByText(/Sign in before you build/)).toBeNull();
  });

  it("opens the choice by itself when the harness is not signed in", async () => {
    render("publish-a-daily-video", { harnesses: [detectedHarness({ status: "needs_login", account: null })], recommended: null });
    expect(await screen.findByText("Claude Code is not signed in. Sign in before you build the team.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Done" })).toHaveAttribute("aria-expanded", "true");
  });

  it("sends the harness the person chose, and the one model they named for the whole team", async () => {
    const { calls } = render("publish-a-daily-video", {}, startRoutes);
    await openRunsOn();
    const model = await screen.findByRole("radiogroup", { name: "Model" });
    await userEvent.click(within(model).getByRole("radio", { name: /sonnet/ }));
    await userEvent.click(screen.getByRole("button", { name: "Build this team" }));
    await waitFor(() => expect(useRouter().push).toHaveBeenCalled());
    const pick = calls.find((call) => call.method === "POST" && call.url.endsWith("/instantiate"));
    expect(pick?.body).toMatchObject({ harness: { kind: "claude_local", model: "sonnet" } });
  });

  /** Untouched means the machine's own recommendation, and each role keeps the model its job asks for. */
  it("sends the detected harness and no model when nobody touches it", async () => {
    const { calls } = render("publish-a-daily-video", {}, startRoutes);
    await userEvent.click(await screen.findByRole("button", { name: "Build this team" }));
    await waitFor(() => expect(useRouter().push).toHaveBeenCalled());
    expect(calls.find((call) => call.method === "POST" && call.url.endsWith("/instantiate"))?.body).toMatchObject({ harness: { kind: "claude_local", model: null } });
  });

  /**
   * A second team from the same solution is allowed.
   *
   * The screen used to refuse it and offer only a way to the first one. A person who runs two YouTube channels
   * needs two teams, so the button stays and the way to the first one sits under it.
   */
  /**
   * The Team field, section 3.2 of the functional teams design.
   *
   * The page selects the existing team whose name equals the category's default name. The match is exact, the
   * same rule the server uses for a null choice.
   */
  it("selects the existing team with the category's name, and sends it", async () => {
    const { calls } = render("publish-a-daily-video", { teams: [team, { ...team, id: marketingTeamId, name: "Marketing team", slug: "marketing-team" }] }, [instantiateRoute()]);
    const choice = await screen.findByRole("combobox", { name: "Team" });
    await waitFor(() => expect(within(choice).getByRole("option", { name: "Add to Marketing team" })).toHaveProperty("selected", true));
    expect(within(choice).getByRole("option", { name: "Add to Video Production" })).not.toHaveProperty("selected", true);
    expect(within(choice).getByRole("option", { name: "New team" })).not.toHaveProperty("selected", true);
    // The name field shows only while "New team" is on.
    expect(screen.queryByRole("textbox", { name: "Team name" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Build this team" }));
    await waitFor(() => expect(useRouter().push).toHaveBeenCalled());
    const pick = calls.find((call) => call.method === "POST" && call.url.endsWith("/instantiate"));
    expect(pick?.body).toMatchObject({ team: { kind: "existing", teamId: marketingTeamId } });
  });

  it("shows the name field with the category's name when the person picks New team", async () => {
    render("publish-a-daily-video", { teams: [{ ...team, id: marketingTeamId, name: "Marketing team", slug: "marketing-team" }] });
    const choice = await screen.findByRole("combobox", { name: "Team" });
    await waitFor(() => expect(within(choice).getByRole("option", { name: "Add to Marketing team" })).toHaveProperty("selected", true));
    await userEvent.selectOptions(choice, "new");
    expect(within(choice).getByRole("option", { name: "New team" })).toHaveProperty("selected", true);
    expect(screen.getByRole("textbox", { name: "Team name" })).toHaveValue("Marketing team");
  });

  /** A name that differs only in case is another name. The server reads it so, and so does the page. */
  it("does not select a team whose name differs from the category's name only in case", async () => {
    render("publish-a-daily-video", { teams: [{ ...team, id: marketingTeamId, name: "marketing team", slug: "marketing-team" }] });
    const choice = await screen.findByRole("combobox", { name: "Team" });
    await waitFor(() => expect(within(choice).getByRole("option", { name: "New team" })).toHaveProperty("selected", true));
    expect(within(choice).getByRole("option", { name: "Add to marketing team" })).not.toHaveProperty("selected", true);
  });

  /** An organization with no teams has nothing to pick from, so the field is only the name. */
  it("offers a new team with the category's name when none exists, and sends the name the person typed", async () => {
    const { calls } = render("publish-a-daily-video", { teams: [] }, [instantiateRoute()]);
    const field = await screen.findByRole("textbox", { name: "Team name" });
    expect(field).toHaveValue("Marketing team");
    expect(screen.queryByRole("combobox", { name: "Team" })).not.toBeInTheDocument();
    await userEvent.clear(field);
    await userEvent.type(field, "Growth");
    expect(screen.getByLabelText("Task abbreviation")).not.toBeVisible();
    await userEvent.click(screen.getByText("Task abbreviation", { selector: "summary" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Task abbreviation" }), "buy");
    await userEvent.click(screen.getByRole("button", { name: "Build this team" }));
    await waitFor(() => expect(useRouter().push).toHaveBeenCalled());
    const pick = calls.find((call) => call.method === "POST" && call.url.endsWith("/instantiate"));
    expect(pick?.body).toMatchObject({ team: { kind: "new", name: "Growth", taskKey: "BUY" } });
  });

  /** A new team needs a name. The button waits until the field holds one. */
  it("does not build while the new team has no name", async () => {
    render("publish-a-daily-video", { teams: [] });
    const field = await screen.findByRole("textbox", { name: "Team name" });
    await screen.findByText("Runs on Claude Code · opus, sonnet");
    await userEvent.clear(field);
    expect(screen.getByRole("button", { name: "Build this team" })).toBeDisabled();
  });

  /** "Build your own" starts a new team each time. The person can still pick a team that exists. */
  it("selects a new team for Build your own, also when a New team exists", async () => {
    const buildYourOwn = videoSolution({ identity: { ...videoSolution().identity, category: ANY_WORK_CATEGORY } });
    const { calls } = render("publish-a-daily-video", { solutions: [buildYourOwn], teams: [{ ...team, id: marketingTeamId, name: "New team", slug: "new-team" }] }, [instantiateRoute()]);
    const choice = await screen.findByRole("combobox", { name: "Team" });
    await screen.findByRole("option", { name: "Add to New team" });
    expect(within(choice).getByRole("option", { name: "New team" })).toHaveProperty("selected", true);
    expect(within(choice).getByRole("option", { name: "Add to New team" })).not.toHaveProperty("selected", true);
    expect(screen.getByRole("textbox", { name: "Team name" })).toHaveValue("New team");
    await userEvent.click(screen.getByRole("button", { name: "Build this team" }));
    await waitFor(() => expect(useRouter().push).toHaveBeenCalled());
    const pick = calls.find((call) => call.method === "POST" && call.url.endsWith("/instantiate"));
    expect(pick?.body).toMatchObject({ team: { kind: "new", name: "New team" } });
  });

  /** The server says which team it used. A function that joined a team lives under that team's address. */
  it("goes to the team the install answers with", async () => {
    render("publish-a-daily-video", { teams: [{ ...team, id: marketingTeamId, name: "Marketing team", slug: "marketing-team" }] }, [instantiateRoute({ teamId: marketingTeamId, teamSlug: "marketing-team" })]);
    await waitFor(async () => expect(within(await screen.findByRole("combobox", { name: "Team" })).getByRole("option", { name: "Add to Marketing team" })).toHaveProperty("selected", true));
    await userEvent.click(screen.getByRole("button", { name: "Build this team" }));
    await waitFor(() => expect(useRouter().push).toHaveBeenCalledWith("/c/acme/teams/marketing-team"));
  });

  /** While the organization in the path is not known, the page has no teams to offer, so it shows the name alone. */
  it("shows only the name field while the organization in the path is not known", async () => {
    mockFetch(catalogRoutes({ teams: [{ ...team, id: marketingTeamId, name: "Marketing team", slug: "marketing-team" }] }));
    renderWithProviders(<SolutionDetail organizationSlug="not-yet-made" solutionKey="publish-a-daily-video" />, { company: company() });
    expect(await screen.findByRole("textbox", { name: "Team name" })).toHaveValue("Marketing team");
    expect(screen.queryByRole("combobox", { name: "Team" })).not.toBeInTheDocument();
  });

  it("still builds a team for a solution this organization already runs", async () => {
    render("publish-a-daily-video", { functions: [runningFunction()] });
    expect(await screen.findByText("You already run one of these")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Build this team" })).toBeEnabled();
    expect(screen.getByRole("link", { name: "Go to the team you already built" })).toHaveAttribute("href", "/c/acme/f/example-channel");
  });

  describe("what the team connects", () => {
    /** One read slot and one delivery. The delivery is a home the lead picks, so setup does not count it. */
    const withSlots = () =>
      videoSolution({
        startingWork: {
          ...videoSolution().startingWork,
          connections: [{ key: "analytics", label: "Analytics", level: "required", unlocks: "The visits.", fallback: "", purpose: "Read the visits.", kind: "web-analytics", suggested: "googleanalytics" }],
        },
        deliveries: [{ key: "pages", kinds: ["website"], label: "Where your pages are published", purpose: "Publish the page." }],
      });

    it("counts the read slots only, and says how many homes the lead picks", async () => {
      render("publish-a-daily-video", { solutions: [withSlots()] });
      expect(await screen.findByText("1 thing to do before the team starts.")).toBeInTheDocument();
      expect(screen.getByText("The lead picks 1 home for the work in the plan.")).toBeInTheDocument();
    });

    it("lists a read slot by kind, with the tools of the kind and the Composio mark without Composio", async () => {
      render("publish-a-daily-video", { solutions: [withSlots()] });
      const slot = await screen.findByTestId("read-slot-analytics");
      expect(within(slot).getByText("Web analytics")).toBeInTheDocument();
      expect(await within(slot).findByText("Google Analytics")).toBeInTheDocument();
      expect(within(slot).getByText("Plausible Analytics")).toBeInTheDocument();
      expect(within(slot).getByRole("img", { name: "Composio" })).toBeInTheDocument();
      // Nothing is installed yet, so the page offers no connect.
      expect(within(slot).queryByRole("button")).toBeNull();
    });

    it("lists a delivery as one the lead picks in the plan, with its kind", async () => {
      render("publish-a-daily-video", { solutions: [withSlots()] });
      const home = await screen.findByTestId("delivery-pages");
      expect(within(home).getByText("Where your pages are published")).toBeInTheDocument();
      expect(within(home).getByText("Website and CMS. The lead picks this in the plan.")).toBeInTheDocument();
      // Make do: with no tool of the kind, the team hands over the work. Nobody is asked which tool they use.
      expect(within(home).getByText("With no tool of this kind, the team hands over each finished piece for you to paste or publish.")).toBeInTheDocument();
    });

    it("says no home line when the entry names no delivery", async () => {
      render();
      await screen.findByText("1 thing to do before the team starts.");
      expect(screen.queryByText(/The lead picks/)).toBeNull();
    });

    /** No tool holds the start. Part of the work needs a required tool. The rest are optional. */
    it("says part of the work needs a required tool, that the team starts without any, and makes no task of a connection", async () => {
      render();
      const slot = await screen.findByTestId("read-slot-airtable");
      expect(within(slot).getByText("Needed for part of the work")).toBeInTheDocument();
      expect(screen.getByText(/The team starts without any of them\./)).toBeInTheDocument();
      expect(screen.queryByText(/a task asks you/)).toBeNull();
      expect(screen.queryByText(/You pick the tool on that task/)).toBeNull();
    });

    it("says a recommended tool is optional, with what it unlocks and what the team does until then", async () => {
      render();
      const slot = await screen.findByTestId("read-slot-video-builder");
      expect(within(slot).getByText("Optional")).toBeInTheDocument();
      expect(within(slot).getByText("It unlocks: The video.")).toBeInTheDocument();
      expect(within(slot).getByText("Until you connect it: The team renders nothing.")).toBeInTheDocument();
    });

    it("lists no suggested tool, and says the team may suggest one later", async () => {
      const entry = videoSolution();
      const suggested = { key: "keywords", label: "Keyword research", level: "suggested" as const, unlocks: "Real volumes.", fallback: "The team estimates.", purpose: "Read the volumes.", kind: "keyword-research" as const, suggested: null };
      render("publish-a-daily-video", { solutions: [videoSolution({ startingWork: { ...entry.startingWork, connections: [...entry.startingWork.connections, suggested] } })] });
      await screen.findByTestId("read-slot-airtable");
      expect(screen.queryByTestId("read-slot-keywords")).toBeNull();
      expect(screen.getByText("The team may suggest other tools later, under Ways to do better.")).toBeInTheDocument();
    });

    it("says no suggestion line when the entry has no suggested tool", async () => {
      render();
      await screen.findByTestId("read-slot-airtable");
      expect(screen.queryByText(/The team may suggest/)).toBeNull();
    });
  });
});
