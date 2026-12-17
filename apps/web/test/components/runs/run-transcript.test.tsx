import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, company, ids, run, runEvent } from "@test/fixtures";
import { mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { groupEvents, RunTranscript } from "../../../src/components/runs/run-transcript";

// The agent writes Markdown, and these tests read it parsed, so they load the real renderer in place of the stand-in.
jest.mock("react-markdown", () => jest.requireActual("react-markdown/actual"));
jest.mock("remark-gfm", () => jest.requireActual("remark-gfm/actual"));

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
      const blocks = groupEvents([use(1, "flywheel_list_tasks", "call_a"), use(2, "flywheel_me", "call_b"), result(3, "tasks", "call_a", true), result(4, "me", "call_b")]);
      expect(tools(blocks)).toEqual([
        { tool: "flywheel_list_tasks", result: "tasks", isError: true },
        { tool: "flywheel_me", result: "me", isError: false },
      ]);
    });

    it("pairs a result with no id with the last open call", () => {
      const blocks = groupEvents([use(1, "flywheel_list_tasks"), result(2, "tasks")]);
      expect(tools(blocks)).toEqual([{ tool: "flywheel_list_tasks", result: "tasks", isError: false }]);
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
    // With no result, the page list names the page it opened by its host.
    const link = within(await within(section).findByRole("list", { name: "Pages read" })).getByRole("link", { name: "docs.mem0.ai" });
    expect(link).toHaveAttribute("href", "https://docs.mem0.ai/open-source/overview");
    expect(link).toHaveAttribute("target", "_blank");
  });

  /**
   * Run six: only a search showed its pages. A browse, a find in a page and a page open read pages too, and the
   * transcript showed none of them. Each web call's result is `{ pages }`, paired to its call by id.
   */
  describe("the pages each web call read", () => {
    const pages = (...list: [string | null, string][]) => ({ pages: list.map(([title, url]) => ({ title, url, snippet: null })) });
    const call = (seq: number, tool: string, id: string, input: unknown) => runEvent({ id: `019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7${String(seq).padStart(3, "0")}`, seq, kind: "tool_use", data: { tool, id, input } });
    const answer = (seq: number, id: string, content: unknown) => runEvent({ id: `019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7${String(seq).padStart(3, "0")}`, seq, kind: "tool_result", data: { id, content, isError: false } });
    const show = async (items: ReturnType<typeof runEvent>[]) => {
      mockFetch([{ path: `${base}/runs/${ids.run1}/events?after=0&limit=1000`, body: { items, nextAfter: items.length } }]);
      renderWithProviders(<RunTranscript run={run()} companyId={ids.company} blockedReason={null} />);
      const section = await screen.findByRole("region", { name: "Transcript" });
      return await within(section).findByRole("list", { name: "Pages read" });
    };
    const links = (list: HTMLElement) => within(list).getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")]);

    it.each([
      ["web_search", { query: "letta pricing" }, "Searched the web: letta pricing"],
      ["web_browse", {}, "Read web pages"],
      ["web_find_in_page", { pattern: "October" }, "Searched in a web page: October"],
      ["web_open_page", { url: "https://www.letta.com/pricing" }, "Opened a web page"],
    ])("lists the pages a %s call read as links, by title", async (tool, input, words) => {
      const list = await show([call(1, tool, "exec-1", input), answer(2, "exec-1", pages(["Pricing | Letta Docs", "https://www.letta.com/pricing"], [null, "https://mem0.ai/blog/"]))]);
      expect(links(list)).toEqual([
        ["Pricing | Letta Docs", "https://www.letta.com/pricing"],
        ["mem0.ai", "https://mem0.ai/blog/"],
      ]);
      expect(within(screen.getByTestId("web-step")).getAllByText(words).length).toBeGreaterThan(0);
    });

    it("puts web calls in a row on one step line with every page once, and keeps other calls off it", async () => {
      const list = await show([
        call(1, "web_open_page", "exec-1", { url: "https://mem0.ai" }),
        answer(2, "exec-1", pages(["Mem0", "https://mem0.ai/"], ["Mem0 pricing", "https://mem0.ai/pricing"])),
        call(3, "web_browse", "exec-2", {}),
        answer(4, "exec-2", pages(["Pricing | Letta Docs", "https://www.letta.com/pricing"], ["Mem0", "https://mem0.ai/"])),
        call(5, "web_find_in_page", "exec-3", { pattern: "October" }),
        answer(6, "exec-3", pages(["Managing Time in AI Memory", "https://mem0.ai/blog/managing-time-in-ai-memory"])),
        call(7, "flywheel_add_comment", "item_14", { body: "Done." }),
        answer(8, "item_14", { ok: true }),
      ]);
      expect(screen.getAllByTestId("web-step")).toHaveLength(1);
      expect(links(list).map(([name]) => name)).toEqual(["Mem0", "Mem0 pricing", "Pricing | Letta Docs", "Managing Time in AI Memory"]);
      const step = screen.getByTestId("web-step");
      expect(within(step).getByText(/Opened a web page, read web pages, searched in a web page: October/)).toHaveTextContent("3 steps");
      expect(step).not.toHaveTextContent("Added a comment");
    });

    it("lists a page once when one call's result names it twice", async () => {
      const errors = jest.spyOn(console, "error").mockImplementation(() => {});
      const twice = pages(["Installation", "https://hindsight.vectorize.io/developer/installation"], ["Installation", "https://hindsight.vectorize.io/developer/installation"]);
      await show([call(1, "web_search", "exec-1", { query: "hindsight install" }), answer(2, "exec-1", twice)]);
      await userEvent.click(within(screen.getByTestId("web-step")).getAllByText(/Searched the web/).at(-1)!);
      expect(errors.mock.calls.flat().join(" ")).not.toMatch(/same key/);
      errors.mockRestore();
    });

    it("makes no link of an address that is not http or https", async () => {
      const list = await show([call(1, "web_browse", "exec-1", {}), answer(2, "exec-1", pages(["Script", "javascript:alert(1)"], ["Zep", "https://www.getzep.com/pricing/"]))]);
      expect(links(list)).toEqual([["Zep", "https://www.getzep.com/pricing/"]]);
    });
  });

  /** Issue #5: the Readable view printed the agent's Markdown as typed characters, in one block. */
  describe("the agent's Markdown", () => {
    const written = "Here is what I found.\n\n**Chain:** three steps.\n\n- First point\n  - A point under it\n- Second point\n\nSee ACME-12.";

    it("shows the summary with bold, a nested list and paragraphs as elements, and links a task identifier", async () => {
      mockFetch(routes());
      renderWithProviders(<RunTranscript run={run({ summary: written })} companyId={ids.company} blockedReason={null} />, { company: company() });
      const section = await screen.findByRole("region", { name: "Transcript" });
      const header = section.querySelector("header")!;
      expect(within(header).getByText("Chain:").tagName).toBe("STRONG");
      expect(within(header).getByText("Here is what I found.").tagName).toBe("P");
      const outer = within(header).getAllByRole("list")[0]!;
      expect(within(outer).getByText("A point under it").closest("ul")!.parentElement!.closest("ul")).toBe(outer);
      expect(header).not.toHaveTextContent("**");
      expect(within(header).getByRole("link", { name: "ACME-12" })).toHaveAttribute("href", expect.stringContaining("/c/acme/tasks/ACME-12"));
    });

    it("shows each piece of the agent's text with bold, a list and paragraphs as elements", async () => {
      mockFetch([{ path: `${base}/runs/${ids.run1}/events?after=0&limit=1000`, body: { items: [runEvent({ seq: 1, data: { text: written } })], nextAfter: 1 } }]);
      renderWithProviders(<RunTranscript run={run()} companyId={ids.company} blockedReason={null} />, { company: company() });
      const section = await screen.findByRole("region", { name: "Transcript" });
      const bold = await within(section).findByText("Chain:");
      expect(bold.tagName).toBe("STRONG");
      const item = bold.closest("div")!.closest("li")!;
      expect(within(item).getByText("Here is what I found.").tagName).toBe("P");
      expect(within(item).getByText("Second point").tagName).toBe("LI");
      expect(within(item).getByText("A point under it").tagName).toBe("LI");
      expect(item).not.toHaveTextContent("**");
      expect(within(item).getByRole("link", { name: "ACME-12" })).toBeInTheDocument();
    });

    it("draws a half-written list and an unclosed bold while the text arrives", async () => {
      mockFetch([{ path: `${base}/runs/${ids.run1}/events?after=0&limit=1000`, body: { items: [runEvent({ seq: 1, data: { text: "Working on it.\n\n- First\n- **Sec" } })], nextAfter: 1 } }]);
      renderWithProviders(<RunTranscript run={run()} companyId={ids.company} blockedReason={null} />);
      const first = await screen.findByText("First");
      expect(first.tagName).toBe("LI");
      expect(screen.getByText("Working on it.").tagName).toBe("P");
    });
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
