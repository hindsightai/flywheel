import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import type { Agent } from "@hindsightai/shared";
import { agent, api, blocked, cmo, company, harness, harnessList, hired, ids, orgChart, writer } from "@test/fixtures";
import { apiError, mockFetch, pendingFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { team, teamIds } from "@/components/teams/test-fixtures";
import { AgentsPage } from "../../../src/components/agents/agents-page";

const agentsPath = api(`/companies/${ids.company}/agents`);
const harnesses = { path: new RegExp(`^${api("/instance/harnesses")}`), body: harnessList() };

describe("AgentsPage", () => {
  it("shows a skeleton while loading", () => {
    pendingFetch();
    renderWithProviders(<AgentsPage />, { company: company() });
    expect(screen.getByTestId("table-skeleton")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hire agent" })).toBeInTheDocument();
  });

  it("says what to do first when nobody is hired", async () => {
    mockFetch([{ path: agentsPath, body: { items: [] } }, harnesses]);
    renderWithProviders(<AgentsPage />, { company: company() });
    expect(await screen.findByText("No agents yet")).toBeInTheDocument();
    expect(screen.getByText("Hire your first agent. Pick a role; the rest is filled in.")).toBeInTheDocument();
  });

  /** P9 W5: one row per agent — mark, name with role and title, what runs it, when it last ran, its status. The row is the link. */
  it("lists each agent as one row: mark, name, role and title, harness and model, last run, status, manager", async () => {
    const ran = writer({ harness: { kind: "claude_local", config: { model: "claude-opus-5" } }, runtime: { ...writer().runtime, lastRunAt: new Date(Date.now() - 3 * 3600_000).toISOString() } });
    mockFetch([{ path: agentsPath, body: { items: [cmo(), ran] } }, harnesses]);
    renderWithProviders(<AgentsPage />, { company: company() });
    const row = await screen.findByRole("link", { name: /Wren Ito/ });
    expect(row).toHaveAttribute("href", `/c/acme/agents/${ids.writer}`);
    // An agent is drawn as its character.
    expect((within(row).getByRole("img", { name: "Wren Ito" })).closest("[data-agent-avatar]")).not.toBeNull();
    expect(row).toHaveTextContent("Staff writer · reports to Casey Morgan");
    expect(row).not.toHaveTextContent("Engineer · Staff writer");
    expect(await within(row).findByText("claude-opus-5 · Claude Code")).toBeInTheDocument();
    expect(within(row).getByText("3h")).toBeInTheDocument();
    expect(within(row).getByText("Idle")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByText("2 agents")).toBeInTheDocument();
  });

  /** Task 3.2: an agent is named by its role, so the list says once which team each agent works in. */
  it("groups the agents by team, names each team once, and gives each agent one role label", async () => {
    const analyst = agent({ id: ids.cmo, slug: "analyst", role: "pm", name: "Analyst", title: "Analyst" });
    const scribe = writer({ name: "Writer", slug: "writer", title: "Writer", reportsToAgentId: null });
    const loner = agent({ id: ids.retired, slug: "loner", role: "general", name: "Loner", title: "Generalist", status: "active" });
    mockFetch([
      { path: agentsPath, body: { items: [analyst, scribe, loner] } },
      { path: api(`/companies/${ids.company}/teams`), body: { items: [team({ id: teamIds.video, name: "Battlecards", agentIds: [ids.cmo]}), team({ id: teamIds.marketing, name: "Run social media", slug: "run-social-media-team", agentIds: [ids.writer] })] } },
      harnesses,
    ]);
    renderWithProviders(<AgentsPage />, { company: company() });
    const battlecards = await screen.findByRole("list", { name: "Battlecards" });
    expect(within(battlecards).getByRole("link", { name: /Analyst/ })).toHaveTextContent(/^.*Analyst.*$/);
    expect(within(battlecards).queryByText(/Product manager|PM · /)).toBeNull();
    expect(within(screen.getByRole("list", { name: "Run social media" })).getByRole("link", { name: /Writer/ })).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Not in a team" })).getByRole("link", { name: /Loner/ })).toBeInTheDocument();
    expect(screen.getAllByText("Battlecards")).toHaveLength(1);
  });

  it("marks the agent that leads a team", async () => {
    mockFetch([
      { path: agentsPath, body: { items: [cmo(), writer()] } },
      { path: api(`/companies/${ids.company}/teams`), body: { items: [team({ id: teamIds.video, name: "Battlecards", leadAgentId: ids.cmo, agentIds: [ids.cmo, ids.writer] })] } },
      harnesses,
    ]);
    renderWithProviders(<AgentsPage />, { company: company() });
    const list = await screen.findByRole("list", { name: "Battlecards" });
    expect(within(list).getByRole("link", { name: /^Casey Morgan/ })).toHaveAccessibleName(expect.stringContaining("Lead"));
    expect(within(list).getByRole("link", { name: /Wren Ito/ })).not.toHaveTextContent("Lead");
  });

  it("puts each team's lead first in the team's group", async () => {
    mockFetch([
      { path: agentsPath, body: { items: [cmo(), writer()] } },
      { path: api(`/companies/${ids.company}/teams`), body: { items: [team({ id: teamIds.video, name: "Battlecards", leadAgentId: ids.writer, agentIds: [ids.cmo, ids.writer] })] } },
      harnesses,
    ]);
    renderWithProviders(<AgentsPage />, { company: company() });
    const rows = within(await screen.findByRole("list", { name: "Battlecards" })).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Wren Ito");
    expect(rows[1]).toHaveTextContent("Casey Morgan");
  });

  it("filters by state from the address and offers the org chart as a view", async () => {
    mockFetch([{ path: agentsPath, body: { items: [cmo(), writer({ status: "paused" })] } }, harnesses, { path: api(`/companies/${ids.company}/org-chart`), body: orgChart() }]);
    globalThis.__hosTestSearch = "status=paused";
    renderWithProviders(<AgentsPage />, { company: company() });
    expect(await screen.findByRole("link", { name: /Wren Ito/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Casey Morgan/ })).toBeNull();
    expect(screen.getByRole("link", { name: "Paused" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Error" })).toHaveAttribute("href", "/?status=error");
    expect(screen.getByRole("link", { name: "Org chart" })).toHaveAttribute("href", "/?status=paused&view=chart");
  });

  it("draws the org chart as a tree of marks when asked for the chart view", async () => {
    mockFetch([{ path: agentsPath, body: { items: [cmo(), writer()] } }, harnesses, { path: api(`/companies/${ids.company}/org-chart`), body: orgChart() }]);
    globalThis.__hosTestSearch = "view=chart";
    renderWithProviders(<AgentsPage />, { company: company() });
    const tree = await screen.findByRole("tree");
    const items = within(tree).getAllByRole("treeitem");
    expect(items).toHaveLength(2);
    const root = items[0] as HTMLElement;
    expect(within(root).getByRole("link", { name: /Casey Morgan/ })).toHaveAttribute("href", `/c/acme/agents/${ids.cmo}`);
    expect(within(within(root).getByRole("group")).getByRole("link", { name: /Wren Ito/ })).toHaveAttribute("href", `/c/acme/agents/${ids.writer}`);
    // An agent is drawn as its character.
    expect((within(root).getByRole("img", { name: "Casey Morgan" })).closest("[data-agent-avatar]")).not.toBeNull();
  });

  it("hires from the role alone: no title field, nothing but the role in the request", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([
      { path: agentsPath, body: { items: [cmo()] } },
      harnesses,
      { method: "POST", path: agentsPath, body: hired(writer({ name: "Engineer", slug: "engineer", title: "Software Engineer", reportsToAgentId: null })) },
    ]);
    renderWithProviders(<AgentsPage />, { company: company() });
    await screen.findByRole("link", { name: /Casey Morgan/ });
    await user.click(screen.getByRole("button", { name: "Hire agent" }));
    const dialog = await screen.findByRole("dialog", { name: "Hire agent" });
    expect(within(dialog).queryByLabelText("Title")).toBeNull();
    expect(within(dialog).queryByRole("combobox", { name: "Manager" })).toBeNull();
    expect(within(dialog).getAllByRole("radio")).toHaveLength(12);
    await user.click(within(dialog).getByRole("radio", { name: "Engineer" }));
    expect(within(dialog).getByLabelText("Name")).toHaveAttribute("placeholder", "Engineer");
    expect(within(dialog).getByLabelText("Name")).toHaveAccessibleDescription("Optional. Defaults to Engineer.");
    await user.click(within(dialog).getByRole("button", { name: "Hire agent" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Engineer hired"));
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ role: "engineer" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("hires directly with the model advertised by the chosen harness", async () => {
    const worker = harness({ kind: "fake", label: "Custom harness", fields: [], modelCheck: { source: "builtin", checkedAt: null, succeededAt: null, checking: false } });
    const calls = mockFetch([
      { path: agentsPath, body: { items: [cmo()] } },
      { path: /instance\/harnesses/, body: harnessList([
        { ...worker, runtimeId: "worker-a", models: [{ id: "only-on-a", detail: "" }, { id: "private-choice", detail: "" }] },
        { ...worker, runtimeId: "worker-b", models: [{ id: "private-choice", detail: "" }] },
      ], "fake") },
      { method: "POST", path: agentsPath, body: hired() },
    ]);
    renderWithProviders(<AgentsPage />, { company: company() });
    await userEvent.click(await screen.findByRole("button", { name: "Hire agent" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "More" }));
    await userEvent.selectOptions(within(dialog).getByRole("combobox", { name: "Harness" }), await screen.findByRole("option", { name: "Custom harness" }));
    expect(screen.getByText("Built-in suggestions")).toBeVisible();
    await userEvent.click(within(dialog).getByRole("combobox", { name: "Model" }));
    expect(screen.queryByRole("option", { name: "only-on-a" })).toBeNull();
    expect(screen.queryByRole("option", { name: "opus" })).toBeNull();
    await userEvent.click(await screen.findByRole("option", { name: "private-choice" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Hire agent" }));
    await waitFor(() => expect(calls.find(c => c.method === "POST")?.body).toMatchObject({ harness: { kind: "fake", config: { model: "private-choice" } } }));
  });

  it("names the agent when typed and sends the manager chosen behind More", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([
      { path: agentsPath, body: { items: [cmo()] } },
      harnesses,
      { method: "POST", path: agentsPath, body: hired() },
    ]);
    renderWithProviders(<AgentsPage />, { company: company() });
    await screen.findByRole("link", { name: /Casey Morgan/ });
    await user.click(screen.getByRole("button", { name: "Hire agent" }));
    const dialog = await screen.findByRole("dialog", { name: "Hire agent" });
    await user.click(within(dialog).getByRole("radio", { name: "Engineer" }));
    await user.type(within(dialog).getByLabelText("Name"), "Wren Ito");
    await user.click(within(dialog).getByRole("button", { name: "More" }));
    await user.click(within(dialog).getByRole("combobox", { name: "Manager" }));
    await user.click(await screen.findByRole("option", { name: /Casey Morgan/ }));
    await user.click(within(dialog).getByRole("button", { name: "Hire agent" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Wren Ito hired"));
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ role: "engineer", name: "Wren Ito", reportsToAgentId: ids.cmo });
  });

  it("defaults the role to CEO until the company has one, then to Generalist reporting to the CEO", async () => {
    const user = userEvent.setup();
    mockFetch([{ path: agentsPath, body: { items: [] } }, harnesses]);
    const first = renderWithProviders(<AgentsPage />, { company: company() });
    await screen.findByText("No agents yet");
    await user.click(screen.getByRole("button", { name: "Hire agent" }));
    let dialog = await screen.findByRole("dialog", { name: "Hire agent" });
    expect(within(dialog).getByRole("radio", { name: "CEO" })).toBeChecked();
    expect(within(dialog).getByLabelText("Name")).toHaveAttribute("placeholder", "CEO");
    first.unmount();

    mockFetch([{ path: agentsPath, body: { items: [agent({ role: "ceo", name: "CEO", slug: "ceo", title: "Chief Executive Officer" })] } }, harnesses]);
    renderWithProviders(<AgentsPage />, { company: company() });
    await screen.findByRole("link", { name: /CEO/ });
    await user.click(screen.getByRole("button", { name: "Hire agent" }));
    dialog = await screen.findByRole("dialog", { name: "Hire agent" });
    expect(within(dialog).getByRole("radio", { name: "Generalist" })).toBeChecked();
    await user.click(within(dialog).getByRole("button", { name: "More" }));
    expect(within(dialog).getByRole("combobox", { name: "Manager" })).toHaveTextContent("CEO");
  });

  it("shows the server's field errors inline in the Hire dialog and keeps it open", async () => {
    const user = userEvent.setup();
    mockFetch([
      { path: agentsPath, body: { items: [cmo()] } },
      harnesses,
      {
        method: "POST",
        path: agentsPath,
        status: 400,
        body: apiError("validation_failed", "Request validation failed", { fields: [{ path: "name", message: "Provide a name with at least two letters or digits" }] }),
      },
    ]);
    renderWithProviders(<AgentsPage />, { company: company() });
    await screen.findByRole("link", { name: /Casey Morgan/ });
    await user.click(screen.getByRole("button", { name: "Hire agent" }));
    const dialog = await screen.findByRole("dialog", { name: "Hire agent" });
    await user.type(within(dialog).getByLabelText("Name"), "!");
    await user.click(within(dialog).getByRole("button", { name: "Hire agent" }));
    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent("Provide a name with at least two letters or digits");
    expect(alert).toHaveAttribute("id", "hire-name-message");
    expect(within(dialog).getByLabelText("Name")).toHaveAttribute("aria-invalid", "true");
    expect(within(dialog).getByLabelText("Name")).toHaveAttribute("aria-describedby", "hire-name-message");
    expect(toast.error).toHaveBeenCalledWith("Request validation failed", undefined);
    expect(screen.getByRole("dialog", { name: "Hire agent" })).toBeInTheDocument();
  });

  /** P9 rule 4: a stop is a pill in a list; the sentence is the row's title and lives on the agent. */
  it("marks a stopped agent with the kind of stop and keeps the sentence for its page", async () => {
    const stuck = writer({ status: "paused", runtime: { ...writer().runtime, pausedAt: "2026-10-19T10:00:00.000Z", blockedReason: blocked("agent_paused", { agent: "Wren Ito" }) } });
    mockFetch([{ path: agentsPath, body: { items: [cmo(), stuck] } }, harnesses]);
    renderWithProviders(<AgentsPage />, { company: company() });
    const row = await screen.findByRole("link", { name: /Wren Ito/ });
    expect(within(row).getByText("Paused")).toBeInTheDocument();
    expect(within(row).getByText("Agent stopped")).toBeInTheDocument();
    expect(row).toHaveAttribute("title", "Wren Ito is paused. Resume the agent to continue.");
    expect(within(row).queryByRole("status")).toBeNull();
  });

  it("hires with no key screen: the key issued at hire is returned to API clients and never shown here", async () => {
    const user = userEvent.setup();
    const hire = hired();
    mockFetch([
      { path: agentsPath, body: { items: [cmo()] } },
      harnesses,
      { method: "POST", path: agentsPath, body: hire },
    ]);
    renderWithProviders(<AgentsPage />, { company: company() });
    await screen.findByRole("link", { name: /Casey Morgan/ });
    await user.click(screen.getByRole("button", { name: "Hire agent" }));
    const dialog = await screen.findByRole("dialog", { name: "Hire agent" });
    expect(within(dialog).getAllByRole("textbox")).toHaveLength(1); // the optional name; nothing about how the agent runs
    await user.click(within(dialog).getByRole("button", { name: "Hire agent" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Wren Ito hired"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByText(hire.apiKey.token)).toBeNull();
    expect(screen.queryByDisplayValue(hire.apiKey.token)).toBeNull();
  });
});

/**
 * One state, one word.
 *
 * Every row read "Active", "Waiting" and "stopped 2h" at once: three words for one state, two of them saying
 * the opposite of the third. Six of eight also read "Researcher · Researcher". And nothing said which agents
 * could run a command, which is the fact that stopped two companies.
 */
describe("what an agent row says about itself", () => {
  const rowFor = (over: Partial<Agent>) => agent({ name: "Reader", title: "Researcher", role: "researcher", ...over });

  it("prints the role once when the title repeats it", async () => {
    mockFetch([{ path: new RegExp("/agents"), body: { items: [rowFor({})] } }]);
    renderWithProviders(<AgentsPage />, { company: company() });
    const row = (await screen.findByText("Reader")).closest("a") as HTMLElement;
    expect(row).toHaveTextContent("Researcher");
    expect(row.textContent).not.toContain("Researcher · Researcher");
  });

  it("says nothing about being stopped when the stall is one the runtime clears itself", async () => {
    const idle = rowFor({ runtime: { ...agent().runtime, blockedReason: blocked("deferred", {}) } });
    mockFetch([{ path: new RegExp("/agents"), body: { items: [idle] } }]);
    renderWithProviders(<AgentsPage />, { company: company() });
    const row = (await screen.findByText("Reader")).closest("a") as HTMLElement;
    expect(row).toHaveTextContent("Idle");
    expect(row.textContent).not.toContain("stopped");
  });

  it("still shows a stall only a person can clear", async () => {
    const stuck = rowFor({ runtime: { ...agent().runtime, blockedReason: blocked("auth_required", {}) } });
    mockFetch([{ path: new RegExp("/agents"), body: { items: [stuck] } }]);
    renderWithProviders(<AgentsPage />, { company: company() });
    const row = (await screen.findByText("Reader")).closest("a") as HTMLElement;
    expect(row).toHaveTextContent("Setup");
  });

  it("marks an agent that cannot run a command", async () => {
    const noShell = rowFor({ harness: { kind: "claude_local", config: {} }, abilities: { runsCommands: false, readsWeb: true, fetchesFiles: false } });
    const shell = rowFor({ id: ids.writer, name: "Builder", harness: { kind: "codex_local", config: {} }, abilities: { runsCommands: true, readsWeb: true, fetchesFiles: true } });
    mockFetch([{ path: new RegExp("/agents"), body: { items: [noShell, shell] } }]);
    renderWithProviders(<AgentsPage />, { company: company() });
    const row = (await screen.findByText("Reader")).closest("a") as HTMLElement;
    expect(within(row).getByTestId("agent-no-shell")).toHaveTextContent("No shell");
    const other = (await screen.findByText("Builder")).closest("a") as HTMLElement;
    expect(within(other).queryByTestId("agent-no-shell")).toBeNull();
  });

  /**
   * Who is on what.
   *
   * The row carried name, role, harness and idle time. It could not say what anybody was working on, which is
   * the question a list of the team exists to answer, so the Boss opened tasks one at a time to find out.
   */
  /**
   * The page listed eight agents all marked "Active" above a sidebar reading "3 running". "Active" here means
   * the agent is not paused or retired, and the obvious reading of it is the other one.
   */
  it("marks the agents that are running right now, apart from the ones merely switched on", async () => {
    const running = rowFor({ id: ids.writer, name: "Builder", runtime: { pausedAt: null, lastError: null, blockedReason: null, lastRunAt: "2026-10-26T18:00:00.000Z", nextCheckInAt: null, runningRuns: 1 } });
    const idle = rowFor({ name: "Reader" });
    mockFetch([{ path: new RegExp("/agents"), body: { items: [running, idle] } }]);
    renderWithProviders(<AgentsPage />, { company: company() });
    const runningRow = (await screen.findByText("Builder")).closest("a") as HTMLElement;
    // One badge says it, once.
    expect(within(runningRow).getByTestId("agent-status")).toHaveTextContent("Working");
    expect(runningRow.textContent!.match(/Working/g)).toHaveLength(1);
    expect(runningRow).not.toHaveTextContent("Active");
    const idleRow = (await screen.findByText("Reader")).closest("a") as HTMLElement;
    expect(within(idleRow).getByTestId("agent-status")).toHaveTextContent("Idle");
    expect(idleRow).not.toHaveTextContent("Active");
  });

  it("says what an agent is holding, and who they are when they are holding nothing", async () => {
    const busy = rowFor({ id: ids.writer, name: "Builder", working: { taskId: ids.task1, identifier: "ACME-4", title: "Build the map template" } });
    const idle = rowFor({ name: "Reader" });
    mockFetch([{ path: new RegExp("/agents"), body: { items: [busy, idle] } }]);
    renderWithProviders(<AgentsPage />, { company: company() });
    const busyRow = (await screen.findByText("Builder")).closest("a") as HTMLElement;
    expect(within(busyRow).getByTestId("agent-working")).toHaveTextContent("ACME-4 Build the map template");
    const idleRow = (await screen.findByText("Reader")).closest("a") as HTMLElement;
    expect(within(idleRow).queryByTestId("agent-working")).toBeNull();
    expect(idleRow).toHaveTextContent("Researcher");
  });
});
