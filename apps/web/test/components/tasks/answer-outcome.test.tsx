import { act, screen } from "@testing-library/react";
import type { AnswerOutcome } from "@hindsight-os/shared";
import { api, company, ids, interaction, liveRunItem, task, taskSummary } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { stateOf } from "../../../src/components/tasks/answer-outcome";
import { InteractionCard } from "../../../src/components/tasks/interaction-card";

/**
 * On 2026-11-07 the owner answered "Which site is ours?". The answer started the plan task and an agent worked on
 * it. The page said "You accepted" and nothing more, so the owner thought nothing happened.
 */
const answered = interaction({
  taskId: ids.task1,
  status: "accepted",
  title: "Which site is ours?",
  requestedByAgentId: null,
  payload: { setup: true, prompt: "Give the address of our site.", inWords: true, acceptLabel: "Save the answer", rejectLabel: "Decline", rejectRequiresReason: false },
  result: { note: "vectorize.io" },
});

const started: NonNullable<AnswerOutcome["started"]> = {
  taskId: ids.task2,
  identifier: "ACME-2",
  title: "Write the plan",
  status: "in_progress",
  agent: { id: ids.writer, name: "Analyst" },
  run: { id: ids.run1, status: "running", finishedAt: null },
  waitsOn: null,
};
const mayWeSay = { taskId: ids.task3, identifier: "ACME-3", title: "What may a seller say about a competitor?", kind: "question" as const };

function show(outcome: AnswerOutcome, live: unknown = { items: [] }, slug: string | null = "acme") {
  mockFetch([
    { path: api(`/companies/${ids.company}/tasks/${ids.task1}/answer-outcome`), body: outcome },
    { path: api(`/companies/${ids.company}/runs/live`), body: live },
  ]);
  renderWithProviders(<InteractionCard interaction={answered} companyId={ids.company} slug={slug} />, { company: company() });
}

describe("what the answer did", () => {
  it("names the started work, its agent and Working now, and the one question that still waits", async () => {
    const live = { items: [liveRunItem({ task: taskSummary(task({ id: ids.task2, identifier: "ACME-2", status: "in_progress" })) })] };
    show({ interactionId: ids.interaction, started, startsWhen: null, waiting: [mayWeSay] }, live);
    expect(await screen.findByText("Your answer started this work")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Write the plan/ })).toHaveAttribute("href", "/c/acme/tasks/ACME-2");
    expect(screen.getByText("Analyst")).toBeInTheDocument();
    expect(await screen.findByText("Working now")).toBeInTheDocument();
    expect(screen.getByTestId("more-waiting")).toHaveTextContent("1 more question waits for you: What may a seller say about a competitor?");
    expect(screen.getByRole("link", { name: mayWeSay.title })).toHaveAttribute("href", "/c/acme/tasks/ACME-3");
  });

  it("says the started work waits for the person, with the request it holds", async () => {
    show({ interactionId: ids.interaction, started: { ...started, run: { id: ids.run1, status: "completed", finishedAt: "2026-11-07T18:40:41.000Z" }, waitsOn: { title: "Accept the plan of Battlecards" } }, startsWhen: null, waiting: [] });
    expect(await screen.findByRole("link", { name: "Waits for you: Accept the plan of Battlecards" })).toHaveAttribute("href", "/c/acme/tasks/ACME-2");
    expect(screen.queryByTestId("more-waiting")).not.toBeInTheDocument();
  });

  it("names the question the team starts on when the answer started nothing", async () => {
    show({ interactionId: ids.interaction, started: null, startsWhen: { ...mayWeSay, title: "Which site is ours?" }, waiting: [] });
    expect(await screen.findByText(/The team starts when you answer/)).toHaveTextContent("The team starts when you answer: Which site is ours?");
  });

  it("lists more than one wait, and says requests when not all are questions", async () => {
    show({ interactionId: ids.interaction, started, startsWhen: null, waiting: [mayWeSay, { taskId: ids.task1, identifier: "ACME-4", title: "Connect team chat", kind: "request" }] });
    expect(await screen.findByText("2 more requests wait for you:")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Connect team chat" })).toHaveAttribute("href", "/c/acme/tasks/ACME-4");
  });

  it("says the team has the answer when nothing started and nothing else holds the start", async () => {
    show({ interactionId: ids.interaction, started: null, startsWhen: null, waiting: [] });
    expect(await screen.findByText("The team has your answer.")).toBeInTheDocument();
  });

  it("shows nothing when the outcome is about another answer", async () => {
    show({ interactionId: null, started: null, startsWhen: null, waiting: [] });
    expect(await screen.findByText("vectorize.io")).toBeInTheDocument();
    // The outcome query settles, and still nothing shows.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(screen.queryByTestId("answer-outcome")).not.toBeInTheDocument();
  });
});

describe("stateOf", () => {
  it("reads the live run first, then the request, then the newest run", () => {
    const live = (status: "running" | "queued") => ({ items: [liveRunItem({ run: { ...liveRunItem().run, status }, task: taskSummary(task({ id: ids.task2 })) })] });
    expect(stateOf({ ...started, run: null }, live("running")).key).toBe("working");
    expect(stateOf({ ...started, run: null, waitsOn: { title: "x" } }, live("queued")).key).toBe("queued");
    expect(stateOf({ ...started, run: null, status: "todo" }, { items: [] }).key).toBe("queued");
    expect(stateOf({ ...started, run: { id: ids.run1, status: "failed", finishedAt: null } }, { items: [] }).key).toBe("lastRunFailed");
    expect(stateOf({ ...started, status: "done", run: { id: ids.run1, status: "completed", finishedAt: null } }, { items: [] })).toEqual({ tone: "done", key: null });
  });
});
