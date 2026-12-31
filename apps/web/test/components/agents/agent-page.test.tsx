import { act, screen, waitFor, within } from "@testing-library/react";
import { useRouter } from "@/i18n/navigation";
import { team } from "@/components/teams/test-fixtures";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { agentKey, api, blocked, cmo, company, environment, environmentCapabilities, environmentTest, harness, harnessList, ids, liveRunItem, me, run, task, writer } from "@test/fixtures";
import { mockFetch, pendingFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { AgentPage } from "../../../src/components/agents/agent-page";

const base = api(`/companies/${ids.company}`);
const agentPath = `${base}/agents/${ids.writer}`;
const livePath = `${base}/runs/live`;
const routes = (current = writer(), live: MockRoute["body"] = { items: [] }): MockRoute[] => [
  { path: livePath, body: live },
  { path: agentPath, body: current },
  { path: `${base}/agents`, body: { items: [cmo(), current] } },
  { path: `${agentPath}/runs`, body: { items: [], nextCursor: null } },
  { path: `${agentPath}/api-keys`, body: { items: [agentKey()] } },
  { path: new RegExp(`^${api("/instance/harnesses")}`), body: harnessList() },
  // "Where it runs" sits under the harness picker, so the page asks where this company's work can run.
  { path: `${base}/environments`, body: { items: [environment()] } },
  { path: `${base}/environments/capabilities`, body: environmentCapabilities() },
];

describe("AgentPage, one address per agent", () => {
  /** The organization's address gave the same agent a second page, inside the organization's settings menu. */
  it("forwards the organization address of an agent a team holds to its page inside the team", async () => {
    mockFetch([...routes(), { path: `${base}/teams`, body: { items: [team({ agentIds: [ids.writer] })] } }]);
    renderWithProviders(<AgentPage agentId={ids.writer} section="runs" />, { company: company() });
    await waitFor(() => expect(useRouter().replace).toHaveBeenCalledWith(`/c/acme/teams/video-production/agents/${ids.writer}/runs`));
  });

  it("names the team, the list and the agent in the breadcrumb inside a team, each a link", async () => {
    mockFetch([...routes(), { path: `${base}/teams`, body: { items: [team({ agentIds: [ids.writer] })] } }]);
    renderWithProviders(<AgentPage agentId={ids.writer} section="runs" teamSlug="video-production" />, { company: company() });
    const header = await screen.findByTestId("page-header");
    await waitFor(() => expect(within(header).getByRole("link", { name: "Video Production" })).toHaveAttribute("href", "/c/acme/teams/video-production"));
    expect(within(header).getByRole("link", { name: "Agents" })).toHaveAttribute("href", "/c/acme/teams/video-production/agents");
    expect(within(header).getByRole("link", { name: "Wren Ito" })).toHaveAttribute("href", `/c/acme/teams/video-production/agents/${ids.writer}`);
  });
});

describe("AgentPage", () => {
  it("opens sections from the compact profile selector, keeping the team address", async () => {
    mockFetch(routes());
    renderWithProviders(<AgentPage agentId={ids.writer} section="runs" teamSlug="research" />, { company: company() });
    const select = await screen.findByRole("combobox", { name: "Agent section" });
    expect(select).toHaveValue("runs");
    await userEvent.selectOptions(select, "tools");
    expect(useRouter().push).toHaveBeenCalledWith(`/c/acme/teams/research/agents/${ids.writer}/tools`);
    expect(screen.getByRole("button", { name: "Agent actions" })).toBeInTheDocument();
  });

  it("shows a skeleton while loading", () => {
    pendingFetch();
    renderWithProviders(<AgentPage agentId={ids.writer} />, { company: company() });
    expect(screen.getByTestId("page-skeleton")).toBeInTheDocument();
  });

  it("renders the hero, the sub-nav and the overview, with no memory internals", async () => {
    const calls = mockFetch(routes());
    renderWithProviders(<AgentPage agentId={ids.writer} />, { company: company() });
    expect(await screen.findByRole("heading", { name: "Wren Ito" })).toBeInTheDocument();
    // The agent character stands next to the name. With no running run it sleeps.
    expect(within(screen.getByTestId("agent-hero")).getByRole("img", { name: "Wren Ito, idle" })).toBeInTheDocument();
    expect(screen.getAllByText("Staff writer").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Engineer").length).toBeGreaterThan(0); // role badge in the hero and the identity card
    const nav = screen.getByTestId("agent-nav");
    expect(within(nav).getAllByRole("link").map((link) => link.textContent)).toEqual(["Overview", "Charter", "Skills", "Harness", "Tools", "Trust", "API keys", "Tasks", "Runs", "Documents", "Budget"]);
    expect(within(nav).getByRole("link", { name: "Runs" })).toHaveAttribute("href", `/c/acme/agents/${ids.writer}/runs`);
    expect(within(nav).getByRole("link", { name: "Overview" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByText("Latest run")).toBeInTheDocument();
    expect(screen.getByText("Wren Ito has not run yet.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Assign task" })).toBeInTheDocument();
    expect(screen.queryByText(/once runs arrive/)).toBeNull();
    // No run is going, so the agent is idle. "Active" read as "working now".
    expect(screen.getAllByText("Idle").length).toBeGreaterThan(0);
    expect(screen.queryByText("Active")).toBeNull();
    expect(await screen.findByRole("combobox", { name: "Manager" })).toHaveTextContent("Casey Morgan");
    expect(screen.getByText("No direct reports")).toBeInTheDocument();

    expect(screen.queryByTestId("memory-scope-card")).toBeNull();
    expect(screen.queryByText(/flywheel-acme|agent:writer|Hindsight|Memory scope/)).toBeNull();
    expect(calls.some((c) => c.url.endsWith("/memory"))).toBe(false);
  });

  it("saves the charter", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([...routes(), { method: "PATCH", path: `${base}/agents/${ids.writer}`, body: (body: unknown) => writer({ charter: (body as { charter: string }).charter }) }]);
    renderWithProviders(<AgentPage agentId={ids.writer} section="charter" />, { company: company() });
    const editor = await screen.findByRole("textbox", { name: "Charter" });
    expect(screen.getByRole("button", { name: "Save charter" })).toBeDisabled();
    await user.type(editor, "Write clearly.");
    await user.click(screen.getByRole("button", { name: "Save charter" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Charter saved"));
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ charter: "Write clearly." });
  });

  it("retires the agent after confirmation and names where reports go", async () => {
    const user = userEvent.setup();
    // The hook invalidates the company after retiring, so the GET routes must serve the retired agent from then on.
    let current = writer();
    const calls = mockFetch([
      { path: `${base}/agents/${ids.writer}`, body: () => current },
      { path: `${base}/agents`, body: () => ({ items: [cmo(), current] }) },
      { method: "POST", path: `${base}/agents/${ids.writer}/retire`, status: 200, body: () => (current = writer({ status: "retired", reportsToAgentId: null })) },
    ]);
    renderWithProviders(<AgentPage agentId={ids.writer} />, { company: company() });
    await user.click(await screen.findByRole("button", { name: "Retire agent" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Retire Wren Ito?" });
    expect(dialog).toHaveTextContent("Direct reports move to Casey Morgan.");
    await user.click(within(dialog).getByRole("button", { name: "Retire agent" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Wren Ito retired"));
    expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/retire"))).toBe(true);
    expect(await screen.findAllByText("Retired")).not.toHaveLength(0);
  });

  it("keeps an unsaved charter draft when the agent changes under it", async () => {
    const user = userEvent.setup();
    // Stateful: the pause moves the agent to a newer updatedAt, as the server would, and the GETs serve it from then on.
    let current = writer();
    mockFetch([
      { path: `${base}/agents/${ids.writer}`, body: () => current },
      { path: `${base}/agents`, body: () => ({ items: [cmo(), current] }) },
      ...routes().filter((r) => r.path !== agentPath && r.path !== `${base}/agents`),
      { method: "POST", path: `${agentPath}/pause`, status: 200, body: () => (current = writer({ status: "paused", updatedAt: "2026-10-18T13:00:00.000Z" })) },
    ]);
    renderWithProviders(<AgentPage agentId={ids.writer} section="charter" />, { company: company() });
    const editor = await screen.findByRole("textbox", { name: "Charter" });
    await user.type(editor, "Keep me.");
    await user.click(screen.getByRole("button", { name: "Pause" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Wren Ito paused"));
    await waitFor(() => expect(screen.getAllByText("Paused").length).toBeGreaterThan(0));
    expect(screen.getByRole("textbox", { name: "Charter" })).toHaveValue("Keep me.");
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
  });

  it("disables Retire until the agents list has loaded, since the dialog names where reports go", async () => {
    mockFetch([
      { path: `${base}/agents/${ids.writer}`, body: writer() },
      { path: `${base}/agents`, body: new Promise<never>(() => {}) },
    ]);
    renderWithProviders(<AgentPage agentId={ids.writer} />, { company: company() });
    expect(await screen.findByRole("button", { name: "Retire agent" })).toBeDisabled();
  });

  it("lists the tasks assigned to the agent on the Tasks section", async () => {
    mockFetch([...routes(), { path: `${base}/tasks?assignee=agent%3A${ids.writer}`, body: { items: [task()], nextCursor: null } }, { path: api("/me"), body: me() }]);
    renderWithProviders(<AgentPage agentId={ids.writer} section="tasks" />, { company: company() });
    expect(await screen.findByRole("link", { name: /ACME-1/ })).toHaveAttribute("href", "/c/acme/tasks/ACME-1");
    expect(screen.getByText("Write the script")).toBeInTheDocument();
  });

  it("shows the agent's documents on the Documents section", async () => {
    mockFetch([...routes(), { path: `${base}/documents?ownerKind=agent&ownerId=${ids.writer}`, body: { items: [] } }, { path: api("/me"), body: me() }]);
    renderWithProviders(<AgentPage agentId={ids.writer} section="documents" />, { company: company() });
    expect(await screen.findByText("No documents yet")).toBeInTheDocument();
  });

  it("lists the agent's runs on the Runs section: status, trigger, started, duration, comments, cost, each opening the run page", async () => {
    mockFetch([...routes().filter((r) => r.path !== `${agentPath}/runs`), { path: `${agentPath}/runs`, body: { items: [run({ invocationSource: "timer" })], nextCursor: null } }]);
    renderWithProviders(<AgentPage agentId={ids.writer} section="runs" />, { company: company() });
    const row = (await screen.findByText("Check-in")).closest("tr") as HTMLTableRowElement;
    expect(within(row).getByText("Completed")).toBeInTheDocument();
    expect(within(row).getByRole("link")).toHaveAttribute("href", `/c/acme/agents/${ids.writer}/runs/${ids.run1}`);
    expect(within(row).getByText("Oct 19, 2026, 10:00 AM")).toBeInTheDocument();
    expect(within(row).getByText("20s")).toBeInTheDocument();
    expect(within(row).getByText("1")).toBeInTheDocument(); // comments
    expect(within(row).getByText("$0.01")).toBeInTheDocument();
  });

  it("says there are no runs yet on the Runs section", async () => {
    mockFetch(routes());
    renderWithProviders(<AgentPage agentId={ids.writer} section="runs" />, { company: company() });
    expect(await screen.findByText("No runs yet")).toBeInTheDocument();
    expect(screen.getByText("Assign a task to Wren Ito and its first run appears here.")).toBeInTheDocument();
  });

  it("refreshes the inspected runtime, polls and preserves a saved model after a successful empty discovery", async () => {
    const at = "2026-12-28T12:00:00.000Z";
    const check = { checkedAt: at, succeededAt: at, checking: false };
    const initial = harness({
      runtimeId: "worker-a", runtimeLabel: "Worker A",
      releaseCheck: { ...check, source: "registry", state: "available", availableVersion: "2.2.0", instructions: "Update using the team installer." },
      modelCheck: { ...check, source: "cache", error: "The worker timed out." },
    });
    let observations = 0;
    const calls = mockFetch([
      ...routes(writer({ harness: { kind: initial.kind, config: { model: "my-old-model" } } })).filter(r => !(r.path instanceof RegExp)),
      { path: api("/me"), body: me() },
      { path: /instance\/harnesses\?/, body: (_body: unknown, url: string) => {
        if (!url.includes("agentId=")) return harnessList([initial]);
        const phase = observations ? observations++ : 0;
        const worker = phase === 0 ? initial : harness({
          ...initial, version: "2.2.0", models: [], modelCheck: { ...check, source: "cli", checking: phase === 1 },
          releaseCheck: { ...check, source: "registry", state: "current" },
        });
        return harnessList([worker, harness({ ...initial, runtimeId: "worker-b", runtimeLabel: "Worker B", version: "1.0", models: [{ id: "worker-b-only", detail: "" }], modelCheck: { ...check, source: "cli" } })]);
      } },
      { method: "POST", path: api("/instance/harnesses/refresh"), status: 202, body: () => { observations = 1; return {}; } },
    ]);
    renderWithProviders(<AgentPage agentId={ids.writer} section="harness" />, { company: company() });
    expect(await screen.findByText("Update available")).toBeInTheDocument();
    await userEvent.click(screen.getByText("View update instructions"));
    expect(screen.getByText("Update using the team installer.")).toBeVisible();
    expect(screen.getByText(/Showing model choices from/)).toBeVisible();
    expect(screen.queryByText(/Previously selected/)).toBeNull();
    await userEvent.click(await screen.findByRole("button", { name: "Retry" }));
    expect(calls.find(c => c.method === "POST")?.body).toEqual({ companyId: ids.company, agentId: ids.writer, kind: initial.kind, runtimeId: "worker-a" });
    expect(await screen.findByText("Installed version: 2.2.0")).toBeVisible();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Retry" })).toBeNull(), { timeout: 4000 });
    expect(screen.getByText(/Previously selected · no longer listed/)).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Model ID" })).toHaveValue("my-old-model");
    expect(screen.getByRole("button", { name: "Save harness" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Choose model" }));
    expect(screen.queryByRole("option", { name: "Opus" })).toBeNull();
    await userEvent.keyboard("{Escape}");
    await userEvent.selectOptions(screen.getByLabelText("Runtime to inspect"), "worker-b");
    expect(screen.getByText("Installed version: 1.0")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Choose model" }));
    expect(screen.queryByRole("option", { name: "worker-b-only" })).toBeNull();
  });

  it("re-reads the runtime inventory after an offline worker refuses refresh", async () => {
    let offline = false;
    const current = harness({ runtimeId: "gone", modelCheck: { error: "Check failed.", source: "builtin", checkedAt: null, succeededAt: null, checking: false } });
    mockFetch([
      ...routes(writer({ harness: { kind: current.kind, config: {} } })).filter(r => !(r.path instanceof RegExp)),
      { path: /instance\/harnesses/, body: () => harnessList(offline ? [] : [current]) },
      { path: api("/me"), body: me() },
      { method: "POST", path: api("/instance/harnesses/refresh"), status: 404, body: () => {
        offline = true;
        return { error: { code: "not_found", message: "Runtime is offline or unavailable", requestId: "test" } };
      } },
    ]);
    renderWithProviders(<AgentPage agentId={ids.writer} section="harness" />, { company: company() });
    await userEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Runtime is offline or unavailable", undefined));
    expect(await screen.findByText("No execution runtime is available.")).toBeVisible();
    offline = false;
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("button", { name: "Retry" })).toBeVisible();
  });

  it("lets a viewer read a failed release check without offering refresh", async () => {
    const current = harness({ releaseCheck: { state: "unknown", checkedAt: "2026-12-30T10:00:00.000Z", succeededAt: "2026-12-28T10:00:00.000Z", checking: false, source: "registry", error: "Registry offline." } });
    const viewer = me();
    viewer.memberships[0]!.role = "viewer";
    mockFetch([
      ...routes(writer({ harness: { kind: current.kind, config: {} } })).filter(r => !(r.path instanceof RegExp)),
      { path: /instance\/harnesses/, body: harnessList([current]) },
      { path: api("/me"), body: viewer },
    ]);
    renderWithProviders(<AgentPage agentId={ids.writer} section="harness" />, { company: company() });
    expect(await screen.findByText("Couldn’t check for updates. Registry offline.")).toBeVisible();
    expect(screen.getByText(/Last successful release check/)).toBeVisible();
    expect(screen.queryByText("Up to date")).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("renders the harness's fields from the registry's schema and saves them", async () => {
    const user = userEvent.setup();
    let current = writer({ harness: { kind: "process", config: {} } });
    const calls = mockFetch([
      ...routes(current).filter((r) => r.path !== agentPath),
      { path: agentPath, body: () => current },
      { method: "PATCH", path: agentPath, body: (body: unknown) => (current = writer({ ...(body as Partial<ReturnType<typeof writer>>) })) },
    ]);
    renderWithProviders(<AgentPage agentId={ids.writer} section="harness" />, { company: company() });
    expect(await screen.findByRole("heading", { name: "Harness" })).toBeInTheDocument();
    expect(await screen.findByRole("combobox", { name: "Harness" })).toHaveTextContent("Command");
    for (const label of ["Command", "Arguments", "Working directory", "Time limit (seconds)"]) expect(screen.getByLabelText(label)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save harness" })).toBeDisabled();
    await user.type(screen.getByLabelText("Command"), "/usr/local/bin/my-agent");
    await user.click(screen.getByRole("button", { name: "Save harness" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Harness saved"));
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ harness: { kind: "process", config: { command: "/usr/local/bin/my-agent" } } });
  });

  /** The person changed the setup the run refused. Saving is the fix, so the save also clears the stop and starts the agent. */
  it("clears a setup stop and starts the agent when the harness is saved", async () => {
    const user = userEvent.setup();
    let current = writer({ harness: { kind: "process", config: {} }, runtime: { ...writer().runtime, blockedReason: blocked("setup_invalid", { agent: "Wren Ito", detail: "The 'sonnet' model is not supported" }) } });
    const calls = mockFetch([
      ...routes(current).filter((r) => r.path !== agentPath),
      { path: agentPath, body: () => current },
      { method: "PATCH", path: agentPath, body: (body: unknown) => (current = writer({ ...current, ...(body as Partial<ReturnType<typeof writer>>) })) },
      { method: "POST", path: `${agentPath}/clear-error`, body: () => (current = writer({ ...current, runtime: { ...current.runtime, blockedReason: null } })) },
    ]);
    renderWithProviders(<AgentPage agentId={ids.writer} section="harness" />, { company: company() });
    await user.type(await screen.findByLabelText("Command"), "/usr/local/bin/my-agent");
    await user.click(screen.getByRole("button", { name: "Save harness" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url.endsWith("/clear-error"))).toBe(true));
  });

  it("does not clear anything when the harness is saved on an agent with no setup stop", async () => {
    const user = userEvent.setup();
    let current = writer({ harness: { kind: "process", config: {} } });
    const calls = mockFetch([
      ...routes(current).filter((r) => r.path !== agentPath),
      { path: agentPath, body: () => current },
      { method: "PATCH", path: agentPath, body: (body: unknown) => (current = writer({ ...current, ...(body as Partial<ReturnType<typeof writer>>) })) },
    ]);
    renderWithProviders(<AgentPage agentId={ids.writer} section="harness" />, { company: company() });
    await user.type(await screen.findByLabelText("Command"), "/usr/local/bin/my-agent");
    await user.click(screen.getByRole("button", { name: "Save harness" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Harness saved"));
    expect(calls.some((call) => call.url.endsWith("/clear-error"))).toBe(false);
  });

  it("offers only the harnesses an agent can actually be run on", async () => {
    const user = userEvent.setup();
    mockFetch(routes(writer({ harness: { kind: "process", config: {} } })));
    renderWithProviders(<AgentPage agentId={ids.writer} section="harness" />, { company: company() });
    await user.click(await screen.findByRole("combobox", { name: "Harness" }));
    expect(await screen.findByRole("option", { name: /Claude Code/ })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Command/ })).toBeInTheDocument();
    // Detected on the machine, but nothing can run it yet, so it is not a choice to make.
    expect(screen.queryByRole("option", { name: /Cursor/ })).toBeNull();
  });

  /** The same detection the wizard reads, read where there IS an agent: here the next step is the button on this card. */
  it("says what the sign-in check could not answer for the chosen harness, and what to do about it here", async () => {
    const detail = "Installed, but the sign-in check did not answer within 15 s.";
    mockFetch([
      ...routes(writer({ harness: { kind: "claude_local", config: {} } })).filter((r) => !(r.path instanceof RegExp)),
      { path: new RegExp(`^${api("/instance/harnesses")}`), body: harnessList([harness({ status: "unknown", account: null, detail, detailCode: "probe_timeout" })], "claude_local") },
    ]);
    renderWithProviders(<AgentPage agentId={ids.writer} section="harness" />, { company: company() });
    expect(await screen.findByText(detail)).toBeInTheDocument();
    expect(screen.getByText("Test setup to find out.")).toBeInTheDocument();
  });

  it("tests the setup and lists each check as a sentence", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([...routes(writer({ harness: { kind: "claude_local", config: {} } })), { method: "POST", path: `${agentPath}/test-environment`, status: 200, body: environmentTest() }]);
    renderWithProviders(<AgentPage agentId={ids.writer} section="harness" />, { company: company() });
    await user.click(await screen.findByRole("button", { name: "Test setup" }));
    const checks = await screen.findByRole("list", { name: "Setup checks" });
    expect(calls.some((c) => c.method === "POST" && c.url === `${agentPath}/test-environment`)).toBe(true);
    expect(within(checks).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["claude is installed at /usr/local/bin/claude.", "claude is not signed in. Run `claude login` in a terminal."]);
  });

  it("pauses and wakes the agent from the header", async () => {
    const user = userEvent.setup();
    let current = writer();
    const calls = mockFetch([
      ...routes().filter((r) => r.path !== agentPath && r.path !== `${base}/agents`),
      { path: agentPath, body: () => current },
      { path: `${base}/agents`, body: () => ({ items: [cmo(), current] }) },
      { method: "POST", path: `${agentPath}/wakeup`, status: 202, body: { wake: null, run: null, refused: null } },
      { method: "POST", path: `${agentPath}/pause`, status: 200, body: () => (current = writer({ status: "paused", runtime: { ...writer().runtime, pausedAt: "2026-10-19T10:00:00.000Z", blockedReason: blocked("agent_paused", { agent: "Wren Ito" }) } })) },
    ]);
    renderWithProviders(<AgentPage agentId={ids.writer} />, { company: company() });
    await user.click(await screen.findByRole("button", { name: "Wake" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Wren Ito woken"));
    expect(calls.find((c) => c.url === `${agentPath}/wakeup`)?.body).toEqual({});
    expect(screen.queryByRole("button", { name: "Resume" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Pause" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Wren Ito paused"));
    expect(await screen.findByRole("button", { name: "Resume" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Wake" })).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("Wren Ito is paused. Resume the agent to continue.");
  });

  it("clears an error and resumes a paused agent", async () => {
    const user = userEvent.setup();
    let current = writer({ status: "paused", runtime: { ...writer().runtime, pausedAt: "2026-10-19T10:00:00.000Z", lastError: "Not logged in", blockedReason: blocked("agent_error", { agent: "Wren Ito", detail: "Not logged in" }) } });
    const calls = mockFetch([
      ...routes().filter((r) => r.path !== agentPath && r.path !== `${base}/agents`),
      { path: agentPath, body: () => current },
      { path: `${base}/agents`, body: () => ({ items: [cmo(), current] }) },
      { method: "POST", path: `${agentPath}/clear-error`, status: 200, body: () => (current = writer({ ...current, runtime: { ...current.runtime, lastError: null, blockedReason: null } })) },
      { method: "POST", path: `${agentPath}/resume`, status: 200, body: () => (current = writer()) },
    ]);
    renderWithProviders(<AgentPage agentId={ids.writer} />, { company: company() });
    expect(await screen.findByRole("status")).toHaveTextContent("Wren Ito stopped after an error: Not logged in. Clear the error to continue.");
    await user.click(screen.getByRole("button", { name: "Clear error" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Error cleared"));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Clear error" })).toBeNull());
    await user.click(screen.getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Wren Ito resumed"));
    expect(calls.filter((c) => c.method === "POST").map((c) => c.url)).toEqual([`${agentPath}/clear-error`, `${agentPath}/resume`]);
    expect(await screen.findByRole("button", { name: "Pause" })).toBeInTheDocument();
  });

  it("sets the check-in interval from the context pane in minutes", async () => {
    const user = userEvent.setup();
    let current = writer();
    const calls = mockFetch([
      ...routes().filter((r) => r.path !== agentPath),
      { path: agentPath, body: () => current },
      { method: "PATCH", path: agentPath, body: (body: unknown) => (current = writer({ heartbeat: { ...writer().heartbeat, ...(body as { heartbeat: { intervalSec: number } }).heartbeat } })) },
    ]);
    renderWithProviders(<AgentPage agentId={ids.writer} />, { company: company() });
    const select = await screen.findByRole("combobox", { name: "Check-ins" });
    expect(select).toHaveTextContent("Off");
    await user.click(select);
    await user.click(await screen.findByRole("option", { name: "Every 30 minutes" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Check-ins updated"));
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ heartbeat: { intervalSec: 1800, enabled: true } });
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Check-ins" })).toHaveTextContent("Every 30 minutes"));
    expect(screen.getByText("1 active")).toBeInTheDocument(); // the API keys row
  });

  /**
   * UX fixes, Task 10: a new agent starts with its timer off. The picker shows Off for a timer that is off, whatever
   * the interval. Off turns the timer off, and an interval turns it on.
   */
  it("shows Off for an agent whose timer is off, and Off sends the timer off", async () => {
    const user = userEvent.setup();
    let current = writer({ heartbeat: { ...writer().heartbeat, enabled: false, intervalSec: 300 } });
    const calls = mockFetch([
      ...routes().filter((r) => r.path !== agentPath),
      { path: agentPath, body: () => current },
      { method: "PATCH", path: agentPath, body: (body: unknown) => (current = writer({ heartbeat: { ...current.heartbeat, ...(body as { heartbeat: object }).heartbeat } })) },
    ]);
    renderWithProviders(<AgentPage agentId={ids.writer} />, { company: company() });
    const select = await screen.findByRole("combobox", { name: "Check-ins" });
    expect(select).toHaveTextContent("Off");
    await user.click(select);
    await user.click(await screen.findByRole("option", { name: "Every 5 minutes" }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ heartbeat: { intervalSec: 300, enabled: true } }));
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Check-ins" })).toHaveTextContent("Every 5 minutes"));
    await user.click(screen.getByRole("combobox", { name: "Check-ins" }));
    await user.click(await screen.findByRole("option", { name: "Off" }));
    await waitFor(() => expect(calls.filter((c) => c.method === "PATCH").at(-1)?.body).toEqual({ heartbeat: { intervalSec: 0, enabled: false } }));
  });

  /** Task 6.5, B12: a solution sets check-ins every 5 minutes. The picker said "Off" while the runs came. */
  it("shows check-ins every 5 minutes", async () => {
    mockFetch(routes(writer({ heartbeat: { ...writer().heartbeat, intervalSec: 300 } })));
    renderWithProviders(<AgentPage agentId={ids.writer} />, { company: company() });
    expect(await screen.findByRole("combobox", { name: "Check-ins" })).toHaveTextContent("Every 5 minutes");
  });

  /** An interval the picker does not offer is shown in minutes. Rounding it to an option would misstate it. */
  it("shows the minutes of an interval the picker does not offer", async () => {
    mockFetch(routes(writer({ heartbeat: { ...writer().heartbeat, intervalSec: 2400 } })));
    renderWithProviders(<AgentPage agentId={ids.writer} />, { company: company() });
    expect(await screen.findByRole("combobox", { name: "Check-ins" })).toHaveTextContent("Every 40 minutes");
  });

  /** Task 6.5, B13: an agent that blocked itself is stopped. "Active" hid the stop. */
  it("shows Stopped and the sentence for an agent that blocked itself", async () => {
    const stopped = writer({ runtime: { ...writer().runtime, blockedReason: blocked("agent_blocked", { agent: "Wren Ito", detail: "MEMORY-7 needs a Notion page" }) } });
    mockFetch(routes(stopped));
    renderWithProviders(<AgentPage agentId={ids.writer} />, { company: company() });
    const hero = await screen.findByTestId("agent-hero");
    expect(within(hero).getByText("Stopped")).toBeInTheDocument();
    expect(within(hero).queryByText("Active")).toBeNull();
    expect(within(hero).getByText("Wren Ito is blocked: MEMORY-7 needs a Notion page.")).toBeInTheDocument();
  });

  /** Task 6.5, B13: "Last run" and the latest run card read one time. They said 3m and 2m. */
  it("shows one time for the last run and the latest run card", async () => {
    const finished = new Date(Date.now() - 2 * 60_000).toISOString();
    const started = new Date(Date.now() - 3 * 60_000).toISOString();
    const current = writer({ runtime: { ...writer().runtime, lastRunAt: started } });
    mockFetch([...routes(current).filter((r) => r.path !== `${agentPath}/runs`), { path: `${agentPath}/runs`, body: { items: [run({ startedAt: started, finishedAt: finished })], nextCursor: null } }]);
    renderWithProviders(<AgentPage agentId={ids.writer} />, { company: company() });
    // The latest run card, the Last run row, and the line under "Not working now." read one time.
    expect(await screen.findAllByText("2m ago")).toHaveLength(3);
    expect(screen.queryByText("3m ago")).toBeNull();
  });

  describe("the top of the page: what the agent works on now", () => {
    afterEach(() => jest.useRealTimers());
    const now = () => screen.getByRole("region", { name: "Now" });

    it("names the task it works on, links the task and the run, and says since when", async () => {
      mockFetch(routes(writer(), { items: [liveRunItem()] }));
      renderWithProviders(<AgentPage agentId={ids.writer} section="charter" />, { company: company() });
      expect(await within(await screen.findByRole("region", { name: "Now" })).findByRole("link", { name: "ACME-1" })).toHaveAttribute("href", "/c/acme/tasks/ACME-1");
      expect(now()).toHaveTextContent("Write the script");
      expect(now()).toHaveTextContent(/since/);
      expect(within(now()).getByRole("link", { name: "Open the run" })).toHaveAttribute("href", `/c/acme/agents/${ids.writer}/runs/${ids.run1}`);
      expect(within(now()).queryByText("Not working now.")).toBeNull();
    });

    it("wakes the agent character while the agent has a running run", async () => {
      mockFetch(routes(writer(), { items: [liveRunItem()] }));
      renderWithProviders(<AgentPage agentId={ids.writer} section="charter" />, { company: company() });
      expect(await within(await screen.findByTestId("agent-hero")).findByRole("img", { name: "Wren Ito, working" })).toBeInTheDocument();
    });

    it("says Not working now. and links its last run", async () => {
      const finished = new Date(Date.now() - 5 * 60_000).toISOString();
      mockFetch([...routes().filter((r) => r.path !== `${agentPath}/runs`), { path: `${agentPath}/runs`, body: { items: [run({ finishedAt: finished })], nextCursor: null } }]);
      renderWithProviders(<AgentPage agentId={ids.writer} section="charter" />, { company: company() });
      expect(await within(await screen.findByRole("region", { name: "Now" })).findByText("Not working now.")).toBeInTheDocument();
      const last = await within(now()).findByRole("link", { name: /Last run/ });
      expect(last).toHaveAttribute("href", `/c/acme/agents/${ids.writer}/runs/${ids.run1}`);
      expect(last).toHaveTextContent("5m ago");
      expect(within(now()).queryByRole("link", { name: "Open the run" })).toBeNull();
    });

    it("says Not working now. for an agent that has not run", async () => {
      mockFetch(routes());
      renderWithProviders(<AgentPage agentId={ids.writer} section="charter" />, { company: company() });
      expect(await within(await screen.findByRole("region", { name: "Now" })).findByText("Not working now.")).toBeInTheDocument();
      expect(within(now()).queryByRole("link")).toBeNull();
    });

    it("shows the task when a run starts, without a reload", async () => {
      jest.useFakeTimers({ advanceTimers: true });
      let live: { items: ReturnType<typeof liveRunItem>[] } = { items: [] };
      mockFetch(routes(writer(), () => live));
      renderWithProviders(<AgentPage agentId={ids.writer} section="charter" />, { company: company() });
      expect(await within(await screen.findByRole("region", { name: "Now" })).findByText("Not working now.")).toBeInTheDocument();
      live = { items: [liveRunItem()] };
      await act(async () => {
        await jest.advanceTimersByTimeAsync(16_000);
      });
      expect(await within(now()).findByRole("link", { name: "ACME-1" })).toBeInTheDocument();
      expect(within(now()).queryByText("Not working now.")).toBeNull();
    });
  });

  describe("inside a team", () => {
    it("keeps the sections inside the team", async () => {
      mockFetch(routes());
      renderWithProviders(<AgentPage agentId={ids.writer} teamSlug="video-production" />, { company: company() });
      const nav = await screen.findByTestId("agent-nav");
      expect(within(nav).getByRole("link", { name: "Runs" })).toHaveAttribute("href", `/c/acme/teams/video-production/agents/${ids.writer}/runs`);
      expect(within(nav).getByRole("link", { name: "Charter" })).toHaveAttribute("href", `/c/acme/teams/video-production/agents/${ids.writer}/charter`);
    });

    const teamRoot = "/c/acme/teams/video-production";
    /** Every link on the page that opens an agent or a run. Inside a team, each one must stay inside the team. */
    const agentLinks = () => screen.getAllByRole("link").map((link) => link.getAttribute("href") ?? "").filter((href) => href.includes("/agents"));
    const withRuns = (current = writer(), live: MockRoute["body"] = { items: [] }) => [
      ...routes(current, live).filter((r) => r.path !== `${agentPath}/runs`),
      { path: `${agentPath}/runs`, body: { items: [run()], nextCursor: null } },
    ];

    it("keeps the latest run, the last run line and All runs inside the team", async () => {
      mockFetch(withRuns());
      renderWithProviders(<AgentPage agentId={ids.writer} teamSlug="video-production" />, { company: company() });
      expect(await screen.findByRole("link", { name: "All runs" })).toHaveAttribute("href", `${teamRoot}/agents/${ids.writer}/runs`);
      await waitFor(() => expect(agentLinks().filter((href) => href === `${teamRoot}/agents/${ids.writer}/runs/${ids.run1}`)).toHaveLength(2));
      expect(agentLinks().filter((href) => !href.startsWith(`${teamRoot}/`))).toEqual([]);
    });

    it("keeps the running run's link inside the team", async () => {
      mockFetch(withRuns(writer(), { items: [liveRunItem()] }));
      renderWithProviders(<AgentPage agentId={ids.writer} teamSlug="video-production" />, { company: company() });
      expect(await screen.findByRole("link", { name: "Open the run" })).toHaveAttribute("href", `${teamRoot}/agents/${ids.writer}/runs/${ids.run1}`);
      expect(agentLinks().filter((href) => !href.startsWith(`${teamRoot}/`))).toEqual([]);
    });

    it("keeps the rows of the runs section inside the team", async () => {
      mockFetch(withRuns());
      renderWithProviders(<AgentPage agentId={ids.writer} section="runs" teamSlug="video-production" />, { company: company() });
      await waitFor(() => expect(agentLinks()).toContain(`${teamRoot}/agents/${ids.writer}/runs/${ids.run1}`));
      expect(agentLinks().filter((href) => !href.startsWith(`${teamRoot}/`))).toEqual([]);
    });

    it("keeps a direct report's link inside the team", async () => {
      const cmoPath = `${base}/agents/${ids.cmo}`;
      mockFetch([
        ...routes(),
        { path: cmoPath, body: cmo() },
        { path: `${cmoPath}/runs`, body: { items: [], nextCursor: null } },
        { path: `${cmoPath}/api-keys`, body: { items: [] } },
      ]);
      renderWithProviders(<AgentPage agentId={ids.cmo} teamSlug="video-production" />, { company: company() });
      expect(await screen.findByRole("link", { name: "Wren Ito" })).toHaveAttribute("href", `${teamRoot}/agents/${ids.writer}`);
      expect(agentLinks().filter((href) => !href.startsWith(`${teamRoot}/`))).toEqual([]);
    });
  });

  it("puts no link inside a link when the latest run's summary links a task", async () => {
    const summary = "I corrected the comparison in [ACME-1](/c/acme/tasks/ACME-1).";
    mockFetch([...routes().filter((r) => r.path !== `${agentPath}/runs`), { path: `${agentPath}/runs`, body: { items: [run({ summary })], nextCursor: null } }]);
    const { container } = renderWithProviders(<AgentPage agentId={ids.writer} />, { company: company() });
    // Jest stands react-markdown in with plain text, so the test checks where the summary sits: in no link.
    const body = await screen.findByTestId("markdown");
    expect(body).toHaveTextContent(summary);
    expect(body.closest("a")).toBeNull();
    expect(container.querySelector("a a")).toBeNull();
    // The run still opens from the card.
    expect(screen.getAllByRole("link").some((link) => link.getAttribute("href") === `/c/acme/agents/${ids.writer}/runs/${ids.run1}`)).toBe(true);
  });
});
