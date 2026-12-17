import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { api, blocked, cmo, ids, liveRun, me, run, runEvent, taskDetail, writer } from "@test/fixtures";
import { mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { LiveRunBlock } from "../../../src/components/runs/live-run-block";

const base = api(`/companies/${ids.company}`);
const routes = (): MockRoute[] => [
  { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
  { path: api("/me"), body: me() },
  { path: new RegExp(`${base}/runs/${ids.run1}/events`), body: { items: [], nextAfter: null } },
];

/** jsdom has no EventSource; this one hands the test its listeners so frames can be pushed. */
function fakeEventSource() {
  const listeners: Record<string, (e: { data: string }) => void> = {};
  class FakeEventSource {
    constructor(public url: string) {}
    addEventListener(name: string, cb: (e: { data: string }) => void) {
      listeners[name] = cb;
    }
    close() {}
  }
  (globalThis as { EventSource?: unknown }).EventSource = FakeEventSource;
  return listeners;
}

afterEach(() => {
  delete (globalThis as { EventSource?: unknown }).EventSource;
});

describe("LiveRunBlock", () => {
  it("says who is working and for how long, keeps the raw output closed, and fetches the log only when opened", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([...routes(), { path: `${base}/runs/${ids.run1}/log?offset=0&limitBytes=65536`, body: { runId: ids.run1, offset: 0, content: "hello from the tool", nextOffset: null, totalBytes: 19 } }]);
    renderWithProviders(<LiveRunBlock run={liveRun()} task={taskDetail({ status: "in_progress" })} companyId={ids.company} slug="acme" />);
    const block = await screen.findByRole("article", { name: "Wren Ito is working" });
    expect(within(block).getByText(/Working for \d+s/)).toBeInTheDocument();
    expect(within(block).getByText("Running")).toBeInTheDocument();
    const details = within(block).getByText("Run output").closest("details") as HTMLDetailsElement;
    expect(details).not.toHaveAttribute("open");
    expect(calls.some((c) => c.url.includes("/log"))).toBe(false);
    await user.click(within(block).getByText("Run output"));
    expect(await within(block).findByText("hello from the tool")).toBeInTheDocument();
    expect(calls.some((c) => c.url === `${base}/runs/${ids.run1}/log?offset=0&limitBytes=65536`)).toBe(true);
  });

  it("shows what the agent said as it streams in", async () => {
    const listeners = fakeEventSource();
    mockFetch(routes());
    renderWithProviders(<LiveRunBlock run={liveRun()} task={taskDetail({ status: "in_progress" })} companyId={ids.company} slug="acme" />);
    await screen.findByRole("article", { name: "Wren Ito is working" });
    act(() => listeners.assistant!({ data: JSON.stringify(runEvent({ data: { text: "Reading the brief." } })) }));
    expect(screen.getByText("Reading the brief.")).toBeInTheDocument();
    act(() => listeners.tool_use!({ data: JSON.stringify(runEvent({ id: ids.event2, seq: 2, kind: "tool_use", data: { tool: "add_comment" } })) }));
    expect(screen.getByText("Added a comment")).toBeInTheDocument();
  });

  it("cancels the run from the block", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([...routes(), { method: "POST", path: `${base}/runs/${ids.run1}/cancel`, status: 200, body: run({ status: "cancelled" }) }]);
    renderWithProviders(<LiveRunBlock run={liveRun()} task={taskDetail({ status: "in_progress" })} companyId={ids.company} slug="acme" />);
    await user.click(await screen.findByRole("button", { name: "Cancel run" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Run cancelled"));
    expect(calls.some((c) => c.method === "POST" && c.url === `${base}/runs/${ids.run1}/cancel`)).toBe(true);
  });

  it("says the agent is about to start while the run is queued", async () => {
    mockFetch(routes());
    renderWithProviders(<LiveRunBlock run={liveRun({ status: "queued", startedAt: null, processStartedAt: null })} task={taskDetail()} companyId={ids.company} slug="acme" />);
    expect(await screen.findByRole("article", { name: "Wren Ito is about to start" })).toBeInTheDocument();
    expect(screen.queryByText(/Working for/)).toBeNull();
  });

  it("sums up a finished run: comments and cost, no controls", async () => {
    mockFetch(routes());
    renderWithProviders(<LiveRunBlock run={run({ effects: { comments: 1, taskPatches: 0, documents: 0, childTasks: 0, blocked: false, reviewRequested: false, wakeScheduled: false }, costCents: 2, billedCents: 2 })} task={taskDetail()} companyId={ids.company} slug="acme" />);
    const block = await screen.findByRole("article", { name: "Finished" });
    // The sentence and the badge sit in a polite live region, so the change of state is announced.
    expect(block.querySelector('[aria-live="polite"]')).toHaveTextContent("Finished");
    // One comment is one comment. This read "1 comments" on a real screen, next to a sentence about how carefully
    // the product chooses its words.
    expect(block).toHaveTextContent("1 comment");
    expect(block).not.toHaveTextContent("1 comments");
    expect(block).toHaveTextContent("$0.02");
    expect(within(block).queryByRole("button", { name: "Cancel run" })).toBeNull();
    expect(within(block).queryByRole("status")).toBeNull();
  });

  /**
   * The run writes an account of what it did, and the block used to throw it away. An operator looking at a real
   * task saw "Finished · Completed · 1 comment · $0.00" over a fold labelled "Run output", while the run itself
   * had written two thousand words explaining what it delivered and what it could not do. The explanation was in
   * the database the whole time.
   */
  it("shows the run's own account of what it did, as the body of the block", async () => {
    mockFetch(routes());
    const summary = "Marketing Team is staffed.\n\n**What I delivered**\n\n- Content Standards\n- A pilot brief\n";
    renderWithProviders(<LiveRunBlock run={run({ summary })} task={taskDetail()} companyId={ids.company} slug="acme" />);
    const block = await screen.findByRole("article", { name: "Finished" });
    expect(block).toHaveTextContent("Marketing Team is staffed.");
    expect(block).toHaveTextContent("Content Standards");
  });

  /**
   * And what it changed, not only what it said. A run that wrote a document and opened a subtask used to look
   * exactly like one that left a comment and stopped.
   */
  it("names every kind of thing the run changed, and nothing it did not", async () => {
    mockFetch(routes());
    const effects = { comments: 1, taskPatches: 1, documents: 2, childTasks: 1, blocked: false, reviewRequested: false, wakeScheduled: false };
    renderWithProviders(<LiveRunBlock run={run({ effects })} task={taskDetail()} companyId={ids.company} slug="acme" />);
    const block = await screen.findByRole("article", { name: "Finished" });
    expect(block).toHaveTextContent("1 comment");
    expect(block).toHaveTextContent("2 documents");
    expect(block).toHaveTextContent("1 subtask");
    expect(block).toHaveTextContent("1 task update");
  });

  it("says a run changed nothing rather than listing four zeroes", async () => {
    mockFetch(routes());
    const effects = { comments: 0, taskPatches: 0, documents: 0, childTasks: 0, blocked: false, reviewRequested: false, wakeScheduled: false };
    renderWithProviders(<LiveRunBlock run={run({ effects })} task={taskDetail()} companyId={ids.company} slug="acme" />);
    const block = await screen.findByRole("article", { name: "Finished" });
    expect(block).toHaveTextContent("changed nothing on this task");
    // Not "0 comments · 0 documents · 0 subtasks · 0 task updates". The cost is still "$0.00", so this names the
    // zeroes it must not print rather than looking for a bare zero anywhere on the row.
    for (const zero of ["0 comment", "0 document", "0 subtask", "0 task update"]) expect(block).not.toHaveTextContent(zero);
  });

  it("counts more than one comment as comments", async () => {
    mockFetch(routes());
    renderWithProviders(<LiveRunBlock run={run({ effects: { comments: 3, taskPatches: 0, documents: 0, childTasks: 0, blocked: false, reviewRequested: false, wakeScheduled: false }, costCents: 2, billedCents: 2 })} task={taskDetail()} companyId={ids.company} slug="acme" />);
    expect(await screen.findByRole("article", { name: "Finished" })).toHaveTextContent("3 comments");
  });

  it("explains a failed run with the task's sentence, never the code, and offers Retry now", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([...routes(), { method: "POST", path: `${base}/runs/${ids.run1}/retry-now`, status: 202, body: { wake: null, run: null, refused: null } }]);
    const failed = run({ status: "failed", failureCode: "provider_quota", outcome: "failed", effects: null, costCents: null, billedCents: null });
    renderWithProviders(<LiveRunBlock run={failed} task={taskDetail({ blockedReason: blocked("provider_quota", { agent: "Wren Ito", retryAt: "10:05" }) })} companyId={ids.company} slug="acme" />);
    const block = await screen.findByRole("article", { name: "Failed" });
    expect(within(block).getByRole("status")).toHaveTextContent("The model provider is rate limiting Wren Ito; the run retries at 10:05.");
    expect(block).not.toHaveTextContent("provider_quota");
    await user.click(within(block).getByRole("button", { name: "Retry now" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Retry queued"));
    expect(calls.some((c) => c.method === "POST" && c.url === `${base}/runs/${ids.run1}/retry-now`)).toBe(true);
  });

  /**
   * V2, V3: the block showed a summary over three lines of raw JSON. The person said: "I want to be able to drill
   * down and see how the work was done if I need to be." The block now shows the run's messages and its steps.
   */
  describe("how the work was done", () => {
    const work = () => [
      runEvent({ seq: 1, data: { text: "I am reviewing the card." } }),
      runEvent({ seq: 2, kind: "tool_use", data: { tool: "flywheel_get_task_context", input: {} } }),
      runEvent({ seq: 3, kind: "tool_result", data: { content: { content: [{ text: '{"identifier":"BATTLE-11"}' }] }, isError: false } }),
      runEvent({ seq: 4, kind: "tool_use", data: { tool: "flywheel_list_documents", input: {} } }),
      runEvent({ seq: 5, kind: "tool_result", data: { content: { items: [] }, isError: false } }),
      runEvent({ seq: 6, kind: "tool_use", data: { tool: "web_search", input: { query: "mem0 pricing" } } }),
      runEvent({ seq: 7, kind: "tool_result", data: { content: { pages: [{ url: "https://mem0.ai/pricing", title: "Mem0 pricing" }, { url: "javascript:alert(1)", title: "Not a page" }] }, isError: false } }),
      runEvent({ seq: 8, data: { text: "The price is right." } }),
      runEvent({ seq: 9, kind: "tool_use", data: { tool: "count_rivals", input: { market: "memory" } } }),
      runEvent({ seq: 10, data: { text: "Done." } }),
    ];
    const finished = () => [
      ...routes().filter((r) => !String(r.path).includes("/events")),
      { path: `${base}/runs/${ids.run1}/events?after=0&limit=1000`, body: { items: work(), nextAfter: 10 } },
      { path: `${base}/runs/${ids.run1}/log?offset=0&limitBytes=65536`, body: { runId: ids.run1, offset: 0, content: "raw tool output", nextOffset: null, totalBytes: 15 } },
    ];

    it("shows the messages, and groups calls in a row into one step that opens to each call", async () => {
      const user = userEvent.setup();
      mockFetch(finished());
      renderWithProviders(<LiveRunBlock run={run({ summary: "Done." })} task={taskDetail()} companyId={ids.company} slug="acme" />);
      const block = await screen.findByRole("article", { name: "Finished" });
      const transcript = within(block).getByRole("region", { name: "Transcript" });
      expect(await within(transcript).findByText("I am reviewing the card.")).toBeInTheDocument();
      expect(within(transcript).getByText("The price is right.")).toBeInTheDocument();
      // The summary is on top once. The transcript leaves it out.
      expect(within(block).getAllByText("Done.")).toHaveLength(1);
      // A web call is a step of its own, so the pages it read sit on its line. The two other calls make one step.
      const group = within(transcript).getByText(/Read the task's context, listed the documents/);
      expect(group).toHaveTextContent("2 steps");
      expect(group).not.toHaveTextContent("searched the web");
      const fold = group.closest("details") as HTMLDetailsElement;
      expect(fold).not.toHaveAttribute("open");
      await user.click(group);
      expect(fold).toHaveAttribute("open");
      const step = within(fold).getByText("Read the task's context");
      await user.click(step);
      const details = step.closest("details") as HTMLDetailsElement;
      // The result comes out of its wrapper as readable text.
      expect(details).toHaveTextContent('"identifier": "BATTLE-11"');
      expect(details).toHaveTextContent("Get task context");
      expect(details).not.toHaveTextContent("flywheel_get_task_context");
    });

    it("names a web search by its words and links the pages it found", async () => {
      const user = userEvent.setup();
      mockFetch(finished());
      renderWithProviders(<LiveRunBlock run={run()} task={taskDetail()} companyId={ids.company} slug="acme" />);
      const block = await screen.findByRole("article", { name: "Finished" });
      const search = await within(block).findByText("Searched the web: mem0 pricing");
      // The pages show under the step line before it opens.
      const read = within(block).getByRole("list", { name: "Pages read" });
      expect(within(read).getByRole("link", { name: "Mem0 pricing" })).toHaveAttribute("href", "https://mem0.ai/pricing");
      await user.click(search);
      const details = search.closest("details") as HTMLDetailsElement;
      expect(within(details).getByRole("link", { name: "Mem0 pricing" })).toHaveAttribute("href", "https://mem0.ai/pricing");
      // Only a web address becomes a link.
      expect(within(block).queryByRole("link", { name: "Not a page" })).toBeNull();
    });

    it("shows a tool it does not know by its name, with its input", async () => {
      const user = userEvent.setup();
      mockFetch(finished());
      renderWithProviders(<LiveRunBlock run={run()} task={taskDetail()} companyId={ids.company} slug="acme" />);
      const block = await screen.findByRole("article", { name: "Finished" });
      const step = await within(block).findByText("Used count rivals");
      await user.click(step);
      const details = step.closest("details") as HTMLDetailsElement;
      expect(details).toHaveTextContent("Count rivals");
      expect(details).not.toHaveTextContent("count_rivals");
      expect(details).toHaveTextContent('"market": "memory"');
      expect(details).toHaveTextContent("No result was recorded.");
    });

    it("keeps the raw output in its own fold below the transcript, and links to the run page", async () => {
      const user = userEvent.setup();
      const calls = mockFetch(finished());
      renderWithProviders(<LiveRunBlock run={run()} task={taskDetail()} companyId={ids.company} slug="acme" />);
      const block = await screen.findByRole("article", { name: "Finished" });
      const transcript = within(block).getByRole("region", { name: "Transcript" });
      await within(transcript).findByText("I am reviewing the card.");
      // The thread's form has no Readable and Raw switch. The raw output is the fold below.
      expect(within(transcript).queryByRole("button", { name: "Raw" })).toBeNull();
      const raw = within(block).getByText("Run output").closest("details") as HTMLDetailsElement;
      expect(transcript.compareDocumentPosition(raw) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(transcript.contains(raw)).toBe(false);
      expect(raw).not.toHaveAttribute("open");
      expect(calls.some((c) => c.url.includes("/log"))).toBe(false);
      await user.click(within(block).getByText("Run output"));
      expect(await within(block).findByText("raw tool output")).toBeInTheDocument();
      expect(within(block).getByRole("link", { name: "Open the full run" })).toHaveAttribute("href", `/c/acme/agents/${ids.writer}/runs/${ids.run1}`);
    });
  });
});
