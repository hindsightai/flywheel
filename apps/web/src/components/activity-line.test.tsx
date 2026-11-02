import { screen } from "@testing-library/react";
import { TaskActivityKind, type TaskActivity } from "@hindsight-os/shared";
import messages from "@/messages/en.json";
import { api, ids, me, writer } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { ActivityLine } from "./activity-line";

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

  /** Run six: a send-back read as "moved it to another stage", so the thread did not say a person had sent the card back. */
  it("reads a send-back as the person sending it back to the stage, with the note", async () => {
    renderWithProviders(<ActivityLine activity={line("transitioned", { fromStage: "Review", toStage: "Drafting", fromStageId: ids.task1, toStageId: ids.task2, note: "Name the source of the price.", sentBack: true })} companyId={ids.company} projectKeys={new Map()} />);
    expect(screen.getByText("sent it back to Drafting")).toBeInTheDocument();
    expect(screen.getByText("Name the source of the price.")).toBeInTheDocument();
    expect(await screen.findByText("Local Operator")).toBeInTheDocument();
    expect(screen.queryByText("moved it to another stage")).toBeNull();
  });

  /** Run seven, fault N2: a child task's review is a stage on the child. The thread names the stage and the note. */
  it("reads a child handed on for review as entering the review stage, with the owner's note", () => {
    renderWithProviders(<ActivityLine activity={line("transitioned", { fromStage: null, toStage: "Review", note: "Checked the runtime docs.", childReview: "entered", round: 1 })} companyId={ids.company} projectKeys={new Map()} />);
    expect(screen.getByText("handed it on for review in Review, round 1")).toBeInTheDocument();
    expect(screen.getByText("Checked the runtime docs.")).toBeInTheDocument();
  });

  it("reads a child sent back by its reviewer as a send-back, with the reviewer's note", () => {
    renderWithProviders(<ActivityLine activity={line("transitioned", { fromStage: "Review", toStage: "Watched", note: "Cite the page.", childReview: "sent_back", round: 1, review: "fail" })} companyId={ids.company} projectKeys={new Map()} />);
    expect(screen.getByText("sent it back from review")).toBeInTheDocument();
    expect(screen.getByText("Cite the page.")).toBeInTheDocument();
  });

  /** Run seven, fault N4: a deliverable that went out and opened again goes back to its drafting stage. */
  it("reads a deliverable opened again as going back to its drafting stage", () => {
    renderWithProviders(<ActivityLine activity={line("transitioned", { fromStage: "Published", toStage: "Drafted", note: "Refresh the card.", reopened: true })} companyId={ids.company} projectKeys={new Map()} />);
    expect(screen.getByText("opened it again in Drafted")).toBeInTheDocument();
    expect(screen.getByText("Refresh the card.")).toBeInTheDocument();
  });

  it("keeps the plain verb for a move forward", () => {
    renderWithProviders(<ActivityLine activity={line("transitioned", { fromStage: "Drafting", toStage: "Review", note: "" })} companyId={ids.company} projectKeys={new Map()} />);
    expect(screen.getByText("moved it to another stage")).toBeInTheDocument();
  });

  it("names the one thing each governance and tool kind carries, and never a secret's value", () => {
    const cases: [string, Record<string, unknown>, string][] = [
      ["approval_requested", { title: "Spend $200 on ads" }, "Spend $200 on ads"],
      ["question_asked", { title: "Which headline?" }, "Which headline?"],
      ["tool_call", { toolName: "slack.post_message", connectionName: "Slack" }, "slack.post_message"],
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
});
