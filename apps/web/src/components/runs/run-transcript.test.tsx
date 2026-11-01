import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, ids, run, runEvent } from "@/test/fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { groupEvents, RunTranscript } from "./run-transcript";

const base = api(`/companies/${ids.company}`);
const events = () => [
  runEvent({ seq: 1, data: { text: "Reading the brief." } }),
  runEvent({ id: ids.event2, seq: 2, kind: "tool_use", data: { tool: "add_comment", input: { body: "On it." } } }),
  runEvent({ id: ids.wake1, seq: 3, kind: "tool_result", data: { content: { ok: true }, isError: false } }),
  runEvent({ id: ids.key1, seq: 4, kind: "stderr", data: { text: "warning: slow network" } }),
  runEvent({ id: ids.key2, seq: 5, data: { text: "Done." } }),
];
const routes = (): MockRoute[] => [{ path: `${base}/runs/${ids.run1}/events?after=0&limit=1000`, body: { items: events(), nextAfter: 5 } }];

describe("RunTranscript", () => {
  it("groups assistant text as paragraphs, a tool call with its result as one collapsed row, and noise under a system group, with the usage line", async () => {
    const blocks = groupEvents(events());
    expect(blocks.map((b) => b.kind)).toEqual(["text", "tool", "group", "text"]);
    mockFetch(routes());
    renderWithProviders(<RunTranscript run={run()} companyId={ids.company} blockedReason={null} />);
    const section = await screen.findByRole("region", { name: "Transcript" });
    expect(await within(section).findByText("Reading the brief.")).toBeInTheDocument();
    expect(within(section).getByText("Done.")).toBeInTheDocument();
    expect(within(section).getByText("Added a comment")).toBeInTheDocument();
    expect(within(section).getByText("1 system lines")).toBeInTheDocument();
    // The group reads in words; the kind identifier never shows as copy.
    expect(section).toHaveTextContent('Error output: {"text":"warning: slow network"}');
    expect(section).not.toHaveTextContent("stderr:");
    expect(section).toHaveTextContent("10 in · 5 out · 0 cached");
    expect(section).toHaveTextContent("$0.01");
    expect(within(section).getByText("Completed")).toBeInTheDocument();
  });

  /** P10: the summary sat at the top and again as the last paragraph. Token counts had no separators. */
  it("shows the summary once and puts separators in the token counts", async () => {
    mockFetch(routes());
    const summarised = run({ summary: "Done.", usage: { inputTokens: 41274, outputTokens: 1203, cachedInputTokens: 253952, cacheWriteTokens: 0, model: null, provider: null } });
    renderWithProviders(<RunTranscript run={summarised} companyId={ids.company} blockedReason={null} />);
    const section = await screen.findByRole("region", { name: "Transcript" });
    expect(await within(section).findByText("Reading the brief.")).toBeInTheDocument();
    expect(within(section).getAllByText("Done.")).toHaveLength(1);
    expect(section).toHaveTextContent("41,274 in · 1,203 out · 253,952 cached");
  });

  it("switches to the raw log, which opens at once", async () => {
    const user = userEvent.setup();
    mockFetch([...routes(), { path: `${base}/runs/${ids.run1}/log?offset=0&limitBytes=65536`, body: { runId: ids.run1, offset: 0, content: "raw tool output", nextOffset: null, totalBytes: 15 } }]);
    renderWithProviders(<RunTranscript run={run()} companyId={ids.company} blockedReason={null} />);
    await screen.findByText("Reading the brief.");
    await user.click(screen.getByRole("button", { name: "Raw" }));
    expect(await screen.findByText("raw tool output")).toBeInTheDocument();
    expect(screen.queryByText("Reading the brief.")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Readable" }));
    expect(await screen.findByText("Reading the brief.")).toBeInTheDocument();
  });

  /**
   * A failed run has to say why. Five runs failed in four minutes on a live company and the page showed a red pill
   * and nothing else, so the Boss had no way to tell a quota refusal from a crash.
   */
  /** Part 8, Task 8.3: a result answers the call with its id. Without one, it answers the last open call, as before. */
  describe("pairing a result with its call", () => {
    const use = (seq: number, tool: string, id?: string) => runEvent({ id: `019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8${String(seq).padStart(3, "0")}`, seq, kind: "tool_use", data: { tool, input: {}, ...(id ? { id } : {}) } });
    const result = (seq: number, content: unknown, id?: string, isError = false) => runEvent({ id: `019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8${String(seq).padStart(3, "0")}`, seq, kind: "tool_result", data: { content, isError, ...(id ? { id } : {}) } });
    const tools = (blocks: ReturnType<typeof groupEvents>) => blocks.flatMap((b) => (b.kind === "tool" ? [{ tool: b.tool, result: b.result, isError: b.isError }] : []));

    it("pairs a result with the call of the same id, when two calls are open", () => {
      const blocks = groupEvents([use(1, "hos_list_tasks", "call_a"), use(2, "hos_me", "call_b"), result(3, "tasks", "call_a", true), result(4, "me", "call_b")]);
      expect(tools(blocks)).toEqual([
        { tool: "hos_list_tasks", result: "tasks", isError: true },
        { tool: "hos_me", result: "me", isError: false },
      ]);
    });

    it("pairs a result with no id with the last open call", () => {
      const blocks = groupEvents([use(1, "hos_list_tasks"), result(2, "tasks")]);
      expect(tools(blocks)).toEqual([{ tool: "hos_list_tasks", result: "tasks", isError: false }]);
    });
  });

  /** Part 8, Task 8.3: a page the agent opened shows its address as a link. */
  it("shows the page a web_open_page call opened as a link", async () => {
    const opened = [
      runEvent({ seq: 1, kind: "tool_use", data: { tool: "web_open_page", id: "exec-1", input: { url: "https://docs.mem0.ai/open-source/overview" } } }),
      runEvent({ id: ids.event2, seq: 2, data: { text: "Read it." } }),
    ];
    mockFetch([{ path: `${base}/runs/${ids.run1}/events?after=0&limit=1000`, body: { items: opened, nextAfter: 2 } }]);
    renderWithProviders(<RunTranscript run={run()} companyId={ids.company} blockedReason={null} />);
    const section = await screen.findByRole("region", { name: "Transcript" });
    const link = await within(section).findByRole("link", { name: "https://docs.mem0.ai/open-source/overview" });
    expect(link).toHaveAttribute("href", "https://docs.mem0.ai/open-source/overview");
    expect(link).toHaveAttribute("target", "_blank");
  });

  describe("a failed run", () => {
    it("says why it failed, and shows the harness's own words under the sentence", () => {
      mockFetch(routes());
      renderWithProviders(<RunTranscript run={run({ status: "failed", failureCode: "provider_quota", failureMessage: "429 rate_limit_error" })} companyId={ids.company} blockedReason={null} />);
      expect(screen.getByRole("status")).toHaveTextContent("The model provider refused the request: the quota is used up.");
      expect(screen.getByRole("status")).toHaveTextContent("429 rate_limit_error");
    });

    it("says it said nothing, rather than nothing, when the run left no code", () => {
      mockFetch(routes());
      renderWithProviders(<RunTranscript run={run({ status: "failed", failureCode: null, failureMessage: null })} companyId={ids.company} blockedReason={null} />);
      expect(screen.getByRole("status")).toHaveTextContent("The run failed and said nothing about why.");
    });

    it("says nothing about failing when the run did not fail", () => {
      mockFetch(routes());
      renderWithProviders(<RunTranscript run={run()} companyId={ids.company} blockedReason={null} />);
      expect(screen.queryByRole("status")).toBeNull();
    });
  });
});
