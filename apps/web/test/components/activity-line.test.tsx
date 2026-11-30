import { screen } from "@testing-library/react";
import { TaskActivityKind, type TaskActivity } from "@hindsight-os/shared";
import messages from "@/messages/en.json";
import { api, ids, interaction, me, writer } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { ActivityLine } from "../../src/components/activity-line";

/**
 * Every kind the server can write needs a phrase here, and nothing used to check that. Nine of them went missing —
 * all of P3's governance kinds and both of P5a's tool-access ones — and each crashed the task page it appeared on
 * with `MISSING_MESSAGE: Could not resolve tasks.activity.approval_requested`. The thread of any task that had been
 * through an approval, a question, a budget stop, a supervisor action, a tool call or a credential request was
 * broken, and the only way to find out was to open one.
 *
 * The catalogue test is the fix. `blocked-reason.test.ts` has had the same shape since P2, which is why no blocked
 * code has ever gone missing; the activity kinds simply never got one.
 */
const line = (kind: string, data: Record<string, unknown> = {}): TaskActivity =>
  ({ id: ids.task1, taskId: ids.task1, companyId: ids.company, kind, data, actor: { kind: "user", id: ids.operator }, createdAt: "2026-10-20T12:00:00.000Z" }) as unknown as TaskActivity;

const phrases = (messages as { tasks: { activity: Record<string, unknown> } }).tasks.activity;

describe("activity line", () => {
  // The line resolves the actor through /me and the agent list, so both have to answer as they do in the product.
  beforeEach(() =>
    mockFetch([
      { path: api("/me"), body: me() },
      { path: api(`/companies/${ids.company}/agents`), body: { items: [writer()] } },
    ]),
  );

  it("has a phrase for every kind the server can write", () => {
    const missing = TaskActivityKind.options.filter((kind) => typeof phrases[kind] !== "string");
    expect(missing).toEqual([]);
  });

  /**
   * The line reads `<actor> <phrase> <detail>`, so the phrase continues the actor's name. One that opened with a
   * capital or ended with a full stop would read as a second sentence jammed against the first.
   */
  it("reads as a continuation of the actor's name", () => {
    const wrong = TaskActivityKind.options.filter((kind) => {
      const phrase = phrases[kind];
      return typeof phrase === "string" && (/^[A-Z]/.test(phrase) || /\.$/.test(phrase));
    });
    expect(wrong).toEqual([]);
  });

  it("renders every kind without throwing, which is the failure that reached an operator", () => {
    for (const kind of TaskActivityKind.options) {
      const { unmount } = renderWithProviders(<ActivityLine activity={line(kind)} companyId={ids.company} projectKeys={new Map()} />);
      expect(screen.getByText(String(phrases[kind]))).toBeInTheDocument();
      unmount();
    }
  });

  /**
   * The operator pays for the CLIs with a subscription, so the cost an adapter reports is an API list price nobody
   * is charged. The ledger books such a run as `included` at zero. The Overview tile and the task rail already say
   * the plan covered it. P22: the feed says nothing about the cost of such a run.
   */
  it("shows a wait on a person as the sentence alone, and calls no wait a failure", () => {
    renderWithProviders(<ActivityLine activity={line("blocked", { code: "approval_pending", params: { agent: "Editor", title: "Accept the plan" } })} companyId={ids.company} projectKeys={new Map()} />);
    expect(screen.getByText("Editor is waiting for you to approve: Accept the plan.")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("could not continue");
    expect(document.body.textContent).not.toContain("The runtime");
  });

  it("keeps could not continue for a real failure", () => {
    renderWithProviders(<ActivityLine activity={line("blocked", { code: "agent_error", params: { agent: "Editor", detail: "no tool" } })} companyId={ids.company} projectKeys={new Map()} />);
    expect(screen.getByText("could not continue")).toBeInTheDocument();
  });

  it("says nothing about the cost of a subscription run and never prints its list price", () => {
    renderWithProviders(<ActivityLine activity={line("run_finished", { outcome: "needs_followup", costCents: 41, billing: "subscription" })} companyId={ids.company} projectKeys={new Map()} />);
    expect(screen.getByText("asked for a follow-up")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("included in your plan");
    expect(document.body.textContent).not.toContain("$");
  });

  it("prints the money for a run the provider's API billed", () => {
    renderWithProviders(<ActivityLine activity={line("run_finished", { outcome: "advanced", costCents: 41, billing: "api" })} companyId={ids.company} projectKeys={new Map()} />);
    expect(document.body.textContent).toContain("$0.41");
  });

  /** Spec 2026-11-03: a task has no stage. An older stage move in a thread reads as the plain verb, send-back or not. */
  it("keeps the plain verb for an older stage move", () => {
    renderWithProviders(<ActivityLine activity={line("transitioned", { fromStage: "Review", toStage: "Drafting", note: "Name the source.", sentBack: true })} companyId={ids.company} projectKeys={new Map()} />);
    expect(screen.getByText("moved it to another stage")).toBeInTheDocument();
  });

  /** WORKPR-52: the answer closed the task in its own write. The line read as if the person changed the status by hand. */
  it("says the answer closed the task when the server marks the status change", () => {
    renderWithProviders(<ActivityLine activity={line("status_changed", { before: "todo", after: "done", byAnswer: true })} companyId={ids.company} projectKeys={new Map()} />);
    expect(screen.getByText("The answer closed this task.")).toBeInTheDocument();
    expect(screen.queryByText("changed the status")).not.toBeInTheDocument();
  });

  it("names the people's status change as before when nothing marks it", () => {
    renderWithProviders(<ActivityLine activity={line("status_changed", { before: "todo", after: "done" })} companyId={ids.company} projectKeys={new Map()} />);
    expect(screen.getByText("changed the status")).toBeInTheDocument();
  });

  it("names the one thing each governance and tool kind carries, and never a secret's value", () => {
    const cases: [string, Record<string, unknown>, string][] = [
      ["approval_requested", { title: "Spend $200 on ads" }, "Spend $200 on ads"],
      ["question_asked", { title: "Which headline?" }, "Which headline?"],
      // WORKPR-38: a title stored with a tool name in it reads in words.
      ["approval_requested", { title: "Approve composio__COMPOSIO_MANAGE_CONNECTIONS for Marketing team" }, "Approve Manage Composio connections for Marketing team"],
      ["tool_call", { toolName: "slack.post_message", connectionName: "Slack" }, "Slack post message"],
      // The key's name is what the Secrets page shows too; the vault never gives a value back to anyone.
      ["secret_proposal", { key: "STRIPE_API_KEY", value: "sk-live-should-never-appear" }, "STRIPE_API_KEY"],
    ];
    for (const [kind, data, expected] of cases) {
      const { unmount } = renderWithProviders(<ActivityLine activity={line(kind, data)} companyId={ids.company} projectKeys={new Map()} />);
      expect(screen.getByText(expected)).toBeInTheDocument();
      expect(document.body.textContent).not.toContain("sk-live-should-never-appear");
      unmount();
    }
  });

  /** The first run of a real lead, 2026-11-30: the boss asked for a change, and the line read "decided an approval". */
  it("says whether the boss approved, declined or asked for a change, and to which request", () => {
    const request = interaction({ id: ids.interaction, kind: "approve", title: "Set the north star: Site", payload: { title: "Set the north star: Site" } });
    const cases: [string, string][] = [
      ["accepted", "approved"],
      ["rejected", "declined"],
      ["change_requested", "asked for a change to"],
    ];
    for (const [status, verb] of cases) {
      const { unmount } = renderWithProviders(<ActivityLine activity={line("approval_decided", { interactionId: request.id, status })} companyId={ids.company} projectKeys={new Map()} requests={[request]} />);
      expect(screen.getByText(verb)).toBeInTheDocument();
      expect(screen.getByText("Set the north star: Site")).toBeInTheDocument();
      expect(document.body.textContent).not.toContain("an approval");
      unmount();
    }
  });

  it("says a request when the line has no request to read the title from", () => {
    renderWithProviders(<ActivityLine activity={line("approval_decided", { interactionId: ids.interaction, status: "change_requested" })} companyId={ids.company} projectKeys={new Map()} />);
    expect(screen.getByText("asked for a change to")).toBeInTheDocument();
    expect(screen.getByText("a request")).toBeInTheDocument();
  });
});
