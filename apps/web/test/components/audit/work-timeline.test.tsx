import { screen, waitFor, within } from "@testing-library/react";
import { WakeReason } from "@hindsight-os/shared";
import messages from "@/messages/en.json";
import { agent, api, company, ids, run, writer } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { WorkTimeline } from "../../../src/components/audit/work-timeline";

const base = api(`/companies/${ids.company}`);
const cleo = () => agent({ id: ids.ceo, slug: "cleo", name: "Cleo Park" });
const task = (fromRoutine: boolean) => ({ id: ids.task1, identifier: "ACME-1", title: "Ship it", fromRoutine });
/** A run as the runs list sends it, with its task. */
const listed = (overrides: Parameters<typeof run>[0], ref: ReturnType<typeof task> | null) => ({ ...run(overrides), task: ref });

/** Four runs of three agents on 19 and 20 October. Each run lasts 20 seconds and uses 15 tokens. */
const runs = () => [
  listed({ id: ids.run1, agentId: ids.writer, invocationSource: "commented", createdAt: "2026-10-19T10:00:00.000Z" }, task(false)),
  listed({ id: ids.run2, agentId: ids.writer, invocationSource: "assigned", startedAt: "2026-10-20T09:00:00.000Z", finishedAt: "2026-10-20T09:00:20.000Z", createdAt: "2026-10-20T09:00:00.000Z" }, task(true)),
  listed({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fe2", agentId: ids.cmo, invocationSource: "timer", taskId: null, startedAt: "2026-10-20T08:00:00.000Z", finishedAt: "2026-10-20T08:00:20.000Z", createdAt: "2026-10-20T08:00:00.000Z" }, null),
  listed({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fe3", agentId: ids.ceo, invocationSource: "manual", status: "failed", startedAt: "2026-10-19T15:00:00.000Z", finishedAt: "2026-10-19T15:00:20.000Z", createdAt: "2026-10-19T15:00:00.000Z" }, task(false)),
];

function show() {
  const calls = mockFetch([
    { path: new RegExp(`${base}/runs\\?`), body: { items: runs(), nextCursor: null } },
    { path: `${base}/agents`, body: { items: [agent(), writer(), cleo()] } },
  ]);
  renderWithProviders(<WorkTimeline />, { company: company() });
  return calls;
}

describe("the work timeline", () => {
  beforeEach(() => jest.spyOn(Date, "now").mockReturnValue(Date.parse("2026-10-20T12:00:00.000Z")));
  afterEach(() => jest.restoreAllMocks());

  it("asks for the runs of the last seven days", async () => {
    const calls = show();
    await screen.findAllByTestId("timeline-row");
    const asked = calls.find((call) => call.url.includes("/runs?"))!.url;
    expect(asked).toContain(`from=${encodeURIComponent("2026-10-14T00:00:00.000Z")}`);
    expect(asked).toContain(`to=${encodeURIComponent("2026-10-21T00:00:00.000Z")}`);
  });

  it("renders one row per agent and one mark per run", async () => {
    show();
    const rows = await screen.findAllByTestId("timeline-row");
    expect(rows).toHaveLength(3);
    expect(screen.getAllByTestId("timeline-mark")).toHaveLength(4);
    const wren = rows.find((row) => within(row).queryByText("Wren Ito"))!;
    expect(within(wren).getAllByTestId("timeline-mark")).toHaveLength(2);
  });

  it("marks a run from a routine or a check-in automatic, and a run from a comment or a person asked", async () => {
    show();
    await screen.findAllByTestId("timeline-row");
    const started = (runId: string) => screen.getAllByTestId("timeline-mark").find((mark) => mark.getAttribute("href")?.endsWith(runId))!.getAttribute("data-started");
    expect(started(ids.run1)).toBe("asked");
    expect(started(ids.run2)).toBe("automatic");
    expect(started("019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fe2")).toBe("automatic");
    expect(started("019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fe3")).toBe("asked");
  });

  it("shows the totals: runs, agents, run time and tokens", async () => {
    show();
    const totals = await screen.findByTestId("timeline-totals");
    expect(within(totals).getByTitle("4")).toBeInTheDocument();
    expect(within(totals).getByTitle("3")).toBeInTheDocument();
    expect(within(totals).getByTitle("1m 20s")).toBeInTheDocument();
    expect(within(totals).getByTitle("60")).toBeInTheDocument();
  });

  it("says on each mark the task, the time range, the result and what started it, and opens the run", async () => {
    show();
    await screen.findAllByTestId("timeline-row");
    const mark = screen.getAllByTestId("timeline-mark").find((candidate) => candidate.getAttribute("href")?.endsWith(ids.run1))!;
    expect(mark).toHaveAttribute("href", `/c/acme/agents/${ids.writer}/runs/${ids.run1}`);
    const label = mark.getAttribute("aria-label")!;
    expect(label).toContain("ACME-1 Ship it");
    expect(label).toContain("10:00 AM");
    expect(label).toContain("Completed");
    expect(label).toContain("Asked: Comment");
  });

  it("says what to do when nothing ran", async () => {
    mockFetch([
      { path: new RegExp(`${base}/runs\\?`), body: { items: [], nextCursor: null } },
      { path: `${base}/agents`, body: { items: [] } },
    ]);
    renderWithProviders(<WorkTimeline />, { company: company() });
    await waitFor(() => expect(screen.getByText("No runs in these days")).toBeInTheDocument());
  });
});

/** A run names why it started with `runs.trigger`. Each wake reason needs its words there. */
describe("the words for why a run started", () => {
  it("has words for every wake reason and for nothing else", () => {
    const words = (messages as { runs: { trigger: Record<string, string> } }).runs.trigger;
    expect(Object.keys(words).sort()).toEqual([...WakeReason.options].sort());
  });

  it("names the run a note of the person starts, and the look-back, in full phrases", () => {
    const words = (messages as { runs: { trigger: Record<string, string> } }).runs.trigger;
    expect(words.setup_change).toBe("Change you asked for");
    expect(words.reflection).toBe("Look back on its own work");
  });
});
