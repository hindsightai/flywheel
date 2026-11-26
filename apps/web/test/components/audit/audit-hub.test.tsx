import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AGENT_ACTION_SENTENCES } from "@hindsight-os/shared";
import messages from "@/messages/en.json";
import { activityHub, api, cmo, company, costBreakdown, costSummary, ids, me, run, writer } from "@test/fixtures";
import { mockFetch, pendingFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { SETTINGS_ITEMS } from "@/components/nav-items";
import { AuditHub } from "../../../src/components/audit/audit-hub";

const base = api(`/companies/${ids.company}`);
const routes = (hub = activityHub()): MockRoute[] => [
  { path: `${base}/activity`, body: hub },
  { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
  { path: `${base}/projects`, body: { items: [] } },
  { path: api("/me"), body: me() },
];

describe("AuditHub", () => {
  it("shows a skeleton while loading", () => {
    pendingFetch();
    renderWithProviders(<AuditHub />, { company: company() });
    expect(screen.getByTestId("card-skeleton")).toBeInTheDocument();
  });

  it("offers nine tabs as addresses, and sits in the settings nav as the organization's audit", async () => {
    mockFetch(routes());
    renderWithProviders(<AuditHub />, { company: company() });
    expect(await screen.findByText("Runs today")).toBeInTheDocument();
    const tabs = within(screen.getByRole("navigation", { name: "Audit views" })).getAllByRole("link");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Activity", "Runs", "Costs", "Budgets", "Timeline", "Agent actions", "Learnings", "Watch", "System"]);
    expect(tabs[0]).toHaveAttribute("aria-current", "page");
    expect(tabs[2]).toHaveAttribute("href", "/?tab=costs");
    expect(SETTINGS_ITEMS.find((item) => item.id === "audit")).toMatchObject({ segment: "audit", settingsGroup: "company" });
  });

  it("shows today's tiles, the recent runs with who ran them, and the feed", async () => {
    mockFetch(routes());
    renderWithProviders(<AuditHub />, { company: company() });
    expect(await screen.findByText("Runs today")).toBeInTheDocument();
    expect(screen.getByTitle("3")).toHaveTextContent("3");
    expect(screen.getByTitle("1")).toHaveTextContent("1"); // failed today
    expect(screen.getByTitle("$0.05")).toHaveTextContent("$0.05");
    const rows = within(screen.getByRole("table")).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    expect(within(rows[0] as HTMLElement).getByText("Failed")).toBeInTheDocument();
    // An agent is drawn as its character.
    expect((await within(rows[0] as HTMLElement).findByRole("img", { name: "Wren Ito" })).closest("[data-agent-avatar]")).not.toBeNull();
    expect(within(rows[0] as HTMLElement).getByRole("link")).toHaveAttribute("href", `/c/acme/agents/${ids.writer}/runs/${ids.run2}`);
    expect(within(rows[1] as HTMLElement).getByText("$0.01")).toBeInTheDocument();
    const feed = screen.getByRole("list", { name: "Recent activity" });
    expect(within(feed).getAllByRole("listitem")).toHaveLength(2);
    expect(await within(feed).findAllByText("Local Operator")).toHaveLength(2);
    expect(screen.getByRole("link", { name: "View all" })).toHaveAttribute("href", "/c/acme/audit?tab=runs");
  });

  it("says what to do when nothing has run", async () => {
    mockFetch(routes(activityHub({ runs: [], today: { runs: 0, costCents: 0, failed: 0 } })));
    renderWithProviders(<AuditHub />, { company: company() });
    expect(await screen.findByText("No runs yet")).toBeInTheDocument();
  });

  it("filters the runs tab by agent and status through the server's query string", async () => {
    const user = userEvent.setup();
    globalThis.__hosTestSearch = "tab=runs";
    const calls = mockFetch([...routes(), { path: /\/runs(\?.*)?$/, body: { items: [run()], nextCursor: null } }]);
    renderWithProviders(<AuditHub />, { company: company() });
    expect(await screen.findByRole("table")).toBeInTheDocument();
    await user.click(screen.getByRole("combobox", { name: "Agent" }));
    await user.click(await screen.findByRole("option", { name: "Wren Ito" }));
    await waitFor(() => expect(calls.some((c) => c.url === `${base}/runs?agentId=${ids.writer}`)).toBe(true));
    await user.click(screen.getByRole("combobox", { name: "Status" }));
    await user.click(await screen.findByRole("option", { name: "Failed" }));
    await waitFor(() => expect(calls.some((c) => c.url === `${base}/runs?agentId=${ids.writer}&status=failed`)).toBe(true));
  });

  it("shows the costs as a tab, without the costs page's own frame", async () => {
    globalThis.__hosTestSearch = "tab=costs";
    mockFetch([...routes(), { path: `${base}/costs/summary`, body: costSummary() }, { path: /\/costs\/breakdown/, body: costBreakdown() }]);
    renderWithProviders(<AuditHub />, { company: company() });
    expect(await screen.findByText("Spent this month")).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1); // the hub's header only
    expect(screen.getByRole("link", { name: "Costs" })).toHaveAttribute("aria-current", "page");
  });

  it("shows each agent's runs on the timeline tab", async () => {
    globalThis.__hosTestSearch = "tab=timeline";
    mockFetch([...routes(), { path: /\/runs\?/, body: { items: [{ ...run(), task: null }], nextCursor: null } }]);
    renderWithProviders(<AuditHub />, { company: company() });
    expect(await screen.findAllByTestId("timeline-row")).toHaveLength(1);
    expect(screen.queryByLabelText("Note")).toBeNull();
  });

  it("keeps the note box and the feed of runs, tasks and hires on the activity tab", async () => {
    mockFetch([...routes(), { path: /\/timeline(\?|$)/, body: { items: [{ kind: "run", id: ids.run1, at: "2026-10-22T00:00:00.000Z", summary: "run completed on ACME-1", actorName: "Wren Ito", href: null }], nextCursor: null } }]);
    renderWithProviders(<AuditHub />, { company: company() });
    expect(await screen.findByLabelText("Note")).toBeInTheDocument();
    expect(await screen.findByText("run completed on ACME-1")).toBeInTheDocument();
  });

  describe("the agent actions tab", () => {
    const action = (overrides: Record<string, unknown> = {}) => ({
      id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f51",
      agentId: ids.writer,
      agentName: "Producer",
      action: "POST /agents/me/tasks/{id}/reassign",
      status: 200,
      result: "allowed",
      runId: ids.run1,
      taskId: ids.task1,
      taskIdentifier: "MYORGA-79",
      onBehalfOf: { kind: "person", by: { kind: "user", id: ids.operator } },
      createdAt: "2026-10-22T00:00:00.000Z",
      ...overrides,
    });
    const show = (items: ReturnType<typeof action>[]) => {
      globalThis.__hosTestSearch = "tab=actions";
      const calls = mockFetch([{ path: new RegExp("/audit/agent-actions"), body: { items, nextCursor: null } }, { path: `${base}/agents`, body: { items: [cmo(), writer({ name: "Producer" })] } }, ...routes()]);
      renderWithProviders(<AuditHub />, { company: company() });
      return calls;
    };

    it("reads a reassign as Producer reassigned MYORGA-79", async () => {
      show([action()]);
      await waitFor(() => expect(screen.getByTestId("agent-action-sentence")).toHaveTextContent(/^Producer reassigned MYORGA-79$/));
      expect(screen.getByRole("link", { name: "MYORGA-79" })).toHaveAttribute("href", "/c/acme/tasks/MYORGA-79");
    });

    it("reads a refusal as what the agent tried and why it was refused", async () => {
      show([action({ action: "POST /agents/me/tasks/{id}/block", status: 400, result: "validation_failed" })]);
      await waitFor(() => expect(screen.getByTestId("agent-action-sentence")).toHaveTextContent(/^Producer tried to block MYORGA-79\. Refused: the request was not valid\.$/));
    });

    /** Run six: the server added these refusals. Each one reads as a sentence, never as "the server answered 409". */
    it.each([
      ["PATCH /companies/{id}/tasks/{id}", 409, "not_a_finishing_stage", "Producer tried to update MYORGA-79. Refused: the task is not in a stage it goes out from."],
      ["POST /agents/me/tasks/{id}/request-review", 409, "nothing_to_review", "Producer tried to ask for a review of MYORGA-79. Refused: the routine's run filed no work, so nothing goes to a person for review."],
      ["PATCH /companies/{id}/tasks/{id}", 403, "forbidden", "Producer tried to update MYORGA-79. Refused: the agent may not do this."],
      ["POST /agents/me/tasks", 400, "validation_failed", "Producer tried to create a task. Refused: the request was not valid."],
      ["POST /companies/{id}/tasks/{id}/move", 404, "not_found", "Producer tried to move MYORGA-79 to another stage. Refused: the thing it named does not exist."],
    ])("reads %s refused with %s %s as a sentence", async (route, status, result, sentence) => {
      show([action({ action: route, status, result })]);
      await waitFor(() => expect(screen.getByTestId("agent-action-sentence")).toHaveTextContent(sentence));
    });

    it("shows a shape it has no sentence for in small type", async () => {
      show([action({ action: "POST /agents/me/something-new" })]);
      expect(await screen.findByText("POST /agents/me/something-new")).toHaveClass("font-mono");
    });

    it("reads a tool call as the use of the tool the path names", async () => {
      show([action({ action: "POST /agents/me/tools/slack_post/call", taskId: null, taskIdentifier: null })]);
      await waitFor(() => expect(screen.getByTestId("agent-action-sentence")).toHaveTextContent(/^Producer used the slack_post tool$/));
    });

    it("has both sentences in the messages for every shape the map knows", () => {
      const sentences = (messages as unknown as { audit: { sentence: Record<string, { done?: string; tried?: string }> } }).audit.sentence;
      const missing = Object.values(AGENT_ACTION_SENTENCES).filter((key) => !sentences[key]?.done?.includes("{agent}") || !sentences[key]?.tried?.includes("{agent}"));
      expect(missing).toEqual([]);
    });

    it("says on whose behalf the agent acted, and opens the run", async () => {
      show([action()]);
      await waitFor(() => expect(screen.getByTestId("agent-action-behalf")).toHaveTextContent("on behalf of You"));
      expect(screen.getByRole("link", { name: "View run" })).toHaveAttribute("href", `/c/acme/agents/${ids.writer}/runs/${ids.run1}`);
    });

    it("says the clock for a run a timer started, and nothing when nothing says", async () => {
      show([action({ onBehalfOf: { kind: "clock" } }), action({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f52", onBehalfOf: null, runId: null })]);
      await waitFor(() => expect(screen.getAllByTestId("agent-action-behalf").map((cell) => cell.textContent)).toEqual(["on behalf of the clock"]));
      expect(screen.getAllByRole("link", { name: "View run" })).toHaveLength(1);
    });

    it("filters by agent and by date through the server's query string, and keeps the Refused filter", async () => {
      const user = userEvent.setup();
      const calls = show([action()]);
      await user.click(await screen.findByRole("combobox", { name: "Agent" }));
      await user.click(await screen.findByRole("option", { name: "Producer" }));
      await waitFor(() => expect(calls.some((c) => c.url.includes(`agentId=${ids.writer}`))).toBe(true));
      await user.type(screen.getByLabelText("From"), "2026-10-20");
      await waitFor(() => expect(calls.some((c) => c.url.includes(`from=${encodeURIComponent(new Date(2026, 9, 20).toISOString())}`))).toBe(true));
      await user.type(screen.getByLabelText("To"), "2026-10-21");
      await waitFor(() => expect(calls.some((c) => c.url.includes(`to=${encodeURIComponent(new Date(2026, 9, 22).toISOString())}`))).toBe(true));
      await user.click(screen.getByRole("button", { name: "Refused" }));
      await waitFor(() => expect(calls.some((c) => c.url.includes("result=refused") && c.url.includes(`agentId=${ids.writer}`))).toBe(true));
    });

    it("downloads a CSV with the sentence, the run and on whose behalf", async () => {
      const user = userEvent.setup();
      let saved: Blob | null = null;
      const create = jest.fn((blob: Blob) => {
        saved = blob;
        return "blob:agent-actions";
      });
      Object.assign(URL, { createObjectURL: create, revokeObjectURL: jest.fn() });
      const click = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
      show([action(), action({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f52", action: "POST /agents/me/tasks/{id}/block", status: 400, result: "validation_failed", onBehalfOf: { kind: "clock" } })]);
      await waitFor(() => expect(screen.getAllByTestId("agent-action-sentence")).toHaveLength(2));
      await user.click(screen.getByRole("button", { name: /Download CSV/ }));
      await waitFor(() => expect(click).toHaveBeenCalled());
      const text = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.readAsText(saved as unknown as Blob);
      });
      const lines = text.split("\n");
      expect(lines[0]).toBe('"When","Agent","What happened","Result","On behalf of","Task","Run"');
      expect(lines[1]).toBe(`"2026-10-22T00:00:00.000Z","Producer","Producer reassigned MYORGA-79","Allowed","You","MYORGA-79","${ids.run1}"`);
      expect(lines[2]).toContain('"Producer tried to block MYORGA-79. Refused: the request was not valid.","Refused","the clock"');
      click.mockRestore();
    });
  });
});
