import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AGENT_ACTION_SENTENCES } from "@hindsight-os/shared";
import messages from "@/messages/en.json";
import { activityHub, api, cmo, company, costBreakdown, costSummary, ids, me, run, writer } from "@/test/fixtures";
import { mockFetch, pendingFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { COMPANY_ITEMS } from "@/components/nav-items";
import { AuditHub } from "./audit-hub";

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

  it("offers eight tabs as addresses, and sits in the sidebar as the company's audit", async () => {
    mockFetch(routes());
    renderWithProviders(<AuditHub />, { company: company() });
    expect(await screen.findByText("Runs today")).toBeInTheDocument();
    const tabs = within(screen.getByRole("navigation", { name: "Audit views" })).getAllByRole("link");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Activity", "Runs", "Costs", "Budgets", "Timeline", "Agent actions", "Learnings", "Watch"]);
    expect(tabs[0]).toHaveAttribute("aria-current", "page");
    expect(tabs[2]).toHaveAttribute("href", "/?tab=costs");
    expect(COMPANY_ITEMS.map((item) => item.id)).toEqual(["agents", "connectors", "audit", "settings"]);
    expect(COMPANY_ITEMS.find((item) => item.id === "audit")?.segment).toBe("audit");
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
    expect(await within(rows[0] as HTMLElement).findByRole("img", { name: "Wren Ito" })).toHaveAttribute("data-identity-palette");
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
      createdAt: "2026-10-22T00:00:00.000Z",
      ...overrides,
    });
    const show = (items: ReturnType<typeof action>[]) => {
      globalThis.__hosTestSearch = "tab=actions";
      mockFetch([{ path: new RegExp("/audit/agent-actions"), body: { items, nextCursor: null } }, { path: `${base}/agents`, body: { items: [cmo(), writer({ name: "Producer" })] } }, ...routes()]);
      renderWithProviders(<AuditHub />, { company: company() });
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

    it("shows a shape it has no sentence for in small type", async () => {
      show([action({ action: "POST /agents/me/tools/slack_post/call" })]);
      expect(await screen.findByText("POST /agents/me/tools/slack_post/call")).toHaveClass("font-mono");
    });

    it("has both sentences in the messages for every shape the map knows", () => {
      const sentences = (messages as unknown as { audit: { sentence: Record<string, { done?: string; tried?: string }> } }).audit.sentence;
      const missing = Object.values(AGENT_ACTION_SENTENCES).filter((key) => !sentences[key]?.done?.includes("{agent}") || !sentences[key]?.tried?.includes("{agent}"));
      expect(missing).toEqual([]);
    });
  });
});
