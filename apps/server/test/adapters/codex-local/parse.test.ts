import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createCodexStreamParser, unwrapCodexError } from "../../../src/adapters/codex-local/parse";
import { createRolloutReader } from "../../../src/adapters/codex-local/rollout";

const fixture = readFileSync(new URL("./__fixtures__/events.jsonl", import.meta.url), "utf8");

describe("codex JSONL parser", () => {
  it("reads the thread id, the last agent message, tool items, and the usage triple with cache hits taken out of input", () => {
    const events: [string, Record<string, unknown>][] = [];
    const p = createCodexStreamParser((kind, data) => events.push([kind, data]));
    for (const line of fixture.split("\n")) p.feed(`${line}\n`);
    const r = p.result();
    expect(r.sessionId).toBe("01a153c1-ec55-7c11-a90e-fb0eda657b1c");
    expect(r.summary).toBe("Posted the hook as a comment.");
    expect(r.usage).toEqual({ inputTokens: 1200, outputTokens: 80, cachedInputTokens: 300, cacheWriteTokens: 0, model: null, provider: "openai", billing: null });
    expect(r.started).toBe(true);
    expect(r.terminal).toBe(true);
    expect(r.failureCode).toBeNull();
    expect(events.map((e) => e[0])).toEqual(["system", "tool_use", "tool_result", "tool_use", "tool_result", "assistant", "usage"]);
    expect(events[1]![1]).toMatchObject({ tool: "command_execution", input: "cat README.md" });
    expect(events[3]![1]).toMatchObject({ tool: "comment_on_task" });
  });

  /**
   * Part 8, Task 8.3: a failed tool call reads as failed, and its result names the call it answers.
   *
   * Battlecards run five: `flywheel_list_tasks` answered a validation error. Codex marked the item `status: "failed"`
   * with `error: null`, and the run event said isError false.
   */
  /** Part E, Task E2: the server reads a runtime fault only from the harness's own events, which the parser names. */
  it("names a sandbox that could not start a command, and a write Codex could not make, and nothing in a command's output", () => {
    const events: [string, Record<string, unknown>][] = [];
    const p = createCodexStreamParser((kind, data) => events.push([kind, data]));
    p.feed('{"type":"item.completed","item":{"id":"c1","type":"command_execution","command":"npm run build","aggregated_output":"bwrap: loopback: Failed RTM_NEWADDR: Operation not permitted\\n","exit_code":1,"status":"failed"}}\n');
    p.feed('{"type":"item.completed","item":{"id":"c2","type":"file_change","changes":[{"path":"/w/_shared/a.png","kind":"add"}],"status":"failed"}}\n');
    // A command that ran and printed the same text, and one that failed on its own.
    p.feed('{"type":"item.completed","item":{"id":"c3","type":"command_execution","command":"cat notes.md","aggregated_output":"notes\\nbwrap: loopback: Failed RTM_NEWADDR\\n","exit_code":1,"status":"failed"}}\n');
    p.feed('{"type":"item.completed","item":{"id":"c4","type":"command_execution","command":"cat log","aggregated_output":"bwrap: loopback: Failed RTM_NEWADDR\\n","exit_code":0,"status":"completed"}}\n');
    expect(events.filter(([kind]) => kind === "system")).toEqual([
      ["system", { subtype: "sandbox_failed", message: "bwrap: loopback: Failed RTM_NEWADDR: Operation not permitted", id: "c1" }],
      ["system", { subtype: "write_failed", message: "Failed to write file /w/_shared/a.png", path: "/w/_shared/a.png", id: "c2" }],
    ]);
  });

  it("marks a failed MCP call as an error, and gives the call and its result the item's id", () => {
    const events: [string, Record<string, unknown>][] = [];
    const p = createCodexStreamParser((kind, data) => events.push([kind, data]));
    p.feed('{"type":"item.completed","item":{"id":"item_1","type":"mcp_tool_call","server":"flywheel","tool":"flywheel_list_tasks","arguments":{"projectId":"x"},"result":{"content":[{"type":"text","text":"{\\"error\\":{\\"code\\":\\"validation_failed\\"}}"}],"structured_content":null},"error":null,"status":"failed"}}\n');
    p.feed('{"type":"item.completed","item":{"id":"item_2","type":"mcp_tool_call","server":"flywheel","tool":"flywheel_me","arguments":{},"result":{"content":[],"structured_content":null},"error":null,"status":"completed"}}\n');
    expect(events.map(([kind, data]) => [kind, data.id, data.isError])).toEqual([
      ["tool_use", "item_1", undefined],
      ["tool_result", "item_1", true],
      ["tool_use", "item_2", undefined],
      ["tool_result", "item_2", false],
    ]);
  });

  /**
   * The model was hardcoded null here, so every Codex run reached `priceUsage` unpriceable and a Codex-only
   * company could never trip its budget cap: one walk counted 26 Claude runs at $70.16 and ignored 153 Codex
   * runs. Codex's own stream never says which model ran, so the adapter's configured one is the only source.
   */
  it("prices against the model the adapter asked for, which the stream itself never names", () => {
    expect(fixture).not.toContain("model");
    const p = createCodexStreamParser(() => {}, "gpt-5-codex");
    for (const line of fixture.split("\n")) p.feed(`${line}\n`);
    expect(p.result().usage).toMatchObject({ model: "gpt-5-codex", provider: "openai" });
  });

  /** An operator who left the model empty got the CLI's default, which is a thing nobody here can know. */
  it("leaves the model null when nobody chose one", () => {
    const p = createCodexStreamParser(() => {}, null);
    for (const line of fixture.split("\n")) p.feed(`${line}\n`);
    expect(p.result().usage).toMatchObject({ model: null });
  });

  /**
   * Codex's stream never says who pays, the same way it never names the model. `codex login status` is the only
   * source, so the adapter passes the billing to the parser beside the model.
   */
  it("takes the billing the adapter learned from the login, because the stream never says", () => {
    expect(fixture).not.toContain("ChatGPT");
    const p = createCodexStreamParser(() => {}, "gpt-5-codex", "subscription");
    for (const line of fixture.split("\n")) p.feed(`${line}\n`);
    expect(p.result().usage).toMatchObject({ model: "gpt-5-codex", billing: "subscription" });
  });

  it("reports api billing when the login used a key", () => {
    const p = createCodexStreamParser(() => {}, "gpt-5-codex", "api");
    for (const line of fixture.split("\n")) p.feed(`${line}\n`);
    expect(p.result().usage).toMatchObject({ billing: "api" });
  });

  /** The login check can fail or time out. Then nobody knows who pays, and the run says so. */
  it("leaves the billing null when the login method was not established", () => {
    const p = createCodexStreamParser(() => {}, null, null);
    for (const line of fixture.split("\n")) p.feed(`${line}\n`);
    expect(p.result().usage).toMatchObject({ billing: null });
  });
  it("handles chunk boundaries inside a line", () => {
    const p = createCodexStreamParser(() => {});
    p.feed('{"type":"thread.started","thr');
    p.feed('ead_id":"t1"}\n');
    expect(p.result().sessionId).toBe("t1");
  });
  it("classifies failures: login → auth_required, rate limit with 'try again at' → provider_quota and a reset time, overloaded → transient, a refused model → model_access, anything else → adapter_failed", () => {
    const err = (line: string) => {
      const p = createCodexStreamParser(() => {});
      p.feed(`${line}\n`);
      return p.result();
    };
    expect(err('{"type":"turn.failed","error":{"message":"Denied","status":401}}').failureCode).toBe("auth_required");
    expect(err('{"type":"error","status":429,"message":"Not logged in"}').failureCode).toBe("provider_quota");
    expect(err('{"type":"error","message":"Browser login failed for website"}').failureCode).not.toBe("auth_required");
    expect(err('{"type":"error","message":"Your refresh token has been revoked"}').failureCode).toBe("auth_required");
    const login = err('{"type":"error","message":"Not logged in. Run `codex login` first."}');
    expect(login).toMatchObject({ terminal: true, failureCode: "auth_required", failureMessage: "Not logged in. Run `codex login` first." });
    expect(err('{"type":"turn.failed","error":{"code":"model_not_found","status":404,"message":"Unavailable"}}').failureCode).toBe("model_access");
    expect(err('{"type":"turn.failed","error":{"code":"model_not_found","status":429,"message":"Rate limit"}}').failureCode).toBe("provider_quota");
    const quota = err('{"type":"turn.failed","error":{"message":"You have hit your usage limit. Try again at 7pm (UTC)."}}');
    expect(quota.failureCode).toBe("provider_quota");
    expect(quota.retryNotBefore).not.toBeNull();
    expect(err('{"type":"error","message":"The server is overloaded (503)."}').failureCode).toBe("transient_upstream");
    expect(err('{"type":"error","message":"codex crashed while writing the patch."}').failureCode).toBe("adapter_failed");
    // Worded, with no envelope to read a status from: still the agent's setup, not the moment.
    expect(err('{"type":"turn.failed","error":{"message":"The \'gpt-5.5\' model is not supported when using Codex with a ChatGPT account."}}')).toMatchObject({ failureCode: "model_access", retryNotBefore: null });
  });

  it("unwraps the provider envelope codex puts in `message`: the status classifies the failure and the message inside is what the run keeps", () => {
    const p = createCodexStreamParser(() => {});
    p.feed('{"type":"turn.failed","error":{"message":"{\\"type\\":\\"error\\",\\"status\\":400,\\"error\\":{\\"type\\":\\"invalid_request_error\\",\\"message\\":\\"The \'gpt-5.5\' model is not supported when using Codex with a ChatGPT account.\\"}}"}}\n');
    expect(p.result()).toMatchObject({
      terminal: true,
      failureCode: "model_access",
      failureMessage: "The 'gpt-5.5' model is not supported when using Codex with a ChatGPT account.",
      retryNotBefore: null,
    });
    expect(unwrapCodexError('{"type":"error","status":429,"error":{"message":"Rate limited."}}')).toEqual({ message: "Rate limited.", status: 429 });
    expect(unwrapCodexError("plain text")).toEqual({ message: "plain text", status: null });
    expect(unwrapCodexError("{not json")).toEqual({ message: "{not json", status: null });
  });
  it("keeps the turn.failed message when error and turn.failed both arrive, and a stream cut after thread.started is started but not terminal", () => {
    const p = createCodexStreamParser(() => {});
    p.feed('{"type":"thread.started","thread_id":"t1"}\n{"type":"item.completed","item":{"id":"item_0","type":"error","message":"Model metadata for `gpt-5.5` not found."}}\n{"type":"turn.started"}\n');
    expect(p.result()).toMatchObject({ started: true, terminal: false, failureCode: null });
    p.feed('{"type":"error","message":"{\\"type\\":\\"error\\",\\"status\\":400}"}\n{"type":"turn.failed","error":{"message":"{\\"type\\":\\"error\\",\\"status\\":400}"}}\n');
    // An envelope with no message inside it: the status still classifies, and the envelope stays the run's record (never a sentence; see runtime/detail).
    expect(p.result()).toMatchObject({ terminal: true, failureCode: "setup_invalid", failureMessage: '{"type":"error","status":400}' });
  });

  /**
   * Task 8.1 (V1). The lines are from run 01a19878-0381 in run_logs: one MCP call, a search and a page open. The
   * rollout fixture holds the same thread's `web_search_end` events, cut to two pages each.
   */
  describe("the research", () => {
    const stream = readFileSync(new URL("./__fixtures__/web-search.jsonl", import.meta.url), "utf8");
    const codexHome = fileURLToPath(new URL("./__fixtures__/codex-home", import.meta.url));

    function run(pagesOf: Parameters<typeof createCodexStreamParser>[3]) {
      const events: [string, Record<string, unknown>][] = [];
      const p = createCodexStreamParser((kind, data) => events.push([kind, data]), "gpt-6-astra", null, pagesOf);
      for (const line of stream.split("\n")) p.feed(`${line}\n`);
      p.flush();
      return events;
    }

    it("records a web search with its queries, and the pages the rollout holds for it", () => {
      const rollout = createRolloutReader(codexHome);
      const events = run((threadId, callId) => rollout.pagesOf(threadId, callId));
      expect(events.map((e) => e[0])).toEqual(["system", "tool_use", "tool_result", "tool_use", "tool_result", "tool_use", "tool_result", "usage"]);
      expect(events[3]![1]).toEqual({
        tool: "web_search",
        id: "exec-8a0b08de-2068-4050-992c-a553c17214d1",
        input: {
          query: "site:mem0.ai pricing Mem0 official",
          queries: ["site:mem0.ai pricing Mem0 official", "site:help.getzep.com OR site:zep.ai pricing Zep official", "site:docs.letta.com OR site:letta.com pricing Letta official", "Hindsight by Vectorize GitHub official open source memory"],
        },
      });
      const pages = (events[4]![1].content as { pages: { title: string | null; url: string }[] }).pages;
      expect(pages.map((page) => page.url)).toEqual(["https://mem0.ai/pricing", "https://vectorize.io/blog/introducing-hindsight-agent-memory-that-works-like-human-memory"]);
      expect(pages[0]!.title).toBe("AI Memory Pricing - LLM Memory Plans Starting Free | Mem0");
    });

    it("records a page open under its own name, with the URL", () => {
      const rollout = createRolloutReader(codexHome);
      const events = run((threadId, callId) => rollout.pagesOf(threadId, callId));
      expect(events[5]![1]).toEqual({ tool: "web_open_page", id: "exec-20a5c65d-1e50-46bc-8994-497c9620f1d4", input: { url: "https://docs.mem0.ai/open-source/overview" } });
      expect((events[6]![1].content as { pages: { url: string }[] }).pages[0]!.url).toBe("https://docs.mem0.ai/open-source/overview");
      // The pages answer the open by its id, so the transcript pairs the two.
      expect(events[6]![1].id).toBe("exec-20a5c65d-1e50-46bc-8994-497c9620f1d4");
    });

    it("keeps the query when no rollout holds the pages, and emits no empty result", () => {
      const events = run(null);
      expect(events.map((e) => e[0])).toEqual(["system", "tool_use", "tool_result", "tool_use", "tool_use", "usage"]);
      expect(events[3]![1]).toMatchObject({ tool: "web_search", input: { query: "site:mem0.ai pricing Mem0 official" } });
      const missing = createRolloutReader("/nonexistent-codex-home");
      expect(missing.pagesOf("01a19878-0dfb-78a2-a03c-f9c470aee3c0", "exec-8a0b08de-2068-4050-992c-a553c17214d1")).toBeNull();
    });

    /**
     * Run six (fault 1). The lines are from run 01a198f3-8ce7 in run_logs, the Watcher's baseline on BATTLE-6: a page
     * open, a browsing call, a find in a page and a comment. Codex now prints `results` on each `web_search` item.
     * Each list is cut to two pages and the thumbnails are gone. The rollout fixture holds the same thread's
     * `item_completed` records with `item.kind: "web.search"`.
     */
    describe("codex 0.166 with results on the item", () => {
      const run6 = readFileSync(new URL("./__fixtures__/web-search-0166.jsonl", import.meta.url), "utf8");

      function parse() {
        const events: [string, Record<string, unknown>][] = [];
        const p = createCodexStreamParser((kind, data) => events.push([kind, data]), "gpt-6-astra", null, null);
        for (const line of run6.split("\n")) p.feed(`${line}\n`);
        p.flush();
        return events;
      }

      it("gives each web item its pages, paired by the item id, with no rollout", () => {
        const events = parse();
        expect(events.map((e) => e[0])).toEqual(["system", "tool_use", "tool_result", "tool_use", "tool_result", "tool_use", "tool_result", "tool_use", "tool_result", "usage"]);
        expect(events[1]![1]).toEqual({ tool: "web_open_page", id: "exec-41f3797e-fdf6-4892-87ba-aaf7be2ea6c7", input: { url: "https://mem0.ai" } });
        expect(events[2]![1]).toMatchObject({ id: "exec-41f3797e-fdf6-4892-87ba-aaf7be2ea6c7", isError: false });
        expect((events[2]![1].content as { pages: { url: string }[] }).pages.map((page) => page.url)).toEqual(["https://mem0.ai/", "https://mem0.ai/pricing"]);
      });

      it("records a browsing call with no query as a browse, never as a search with an empty query", () => {
        const events = parse();
        expect(events[3]![1]).toEqual({ tool: "web_browse", id: "exec-b5e5aabb-3a19-4c9a-83f1-d213a3e2a49c", input: {} });
        const pages = (events[4]![1].content as { pages: { title: string | null; url: string; snippet: string | null }[] }).pages;
        expect(events[4]![1].id).toBe("exec-b5e5aabb-3a19-4c9a-83f1-d213a3e2a49c");
        expect(pages[0]).toEqual({ title: "Pricing | Letta Docs", url: "https://www.letta.com/pricing", snippet: null });
      });

      it("records a find in a page with its pattern and the pages it read", () => {
        const events = parse();
        expect(events[5]![1]).toEqual({ tool: "web_find_in_page", id: "exec-0ff7ab87-dcc7-4f80-9da2-a3acb6ffd17b", input: { pattern: "October" } });
        expect((events[6]![1].content as { pages: { url: string }[] }).pages[0]!.url).toBe("https://www.letta.com/blog/context-repositories");
      });

      it("keeps the comment's own result on the comment", () => {
        const events = parse();
        expect(events[7]![1]).toMatchObject({ tool: "flywheel_add_comment", id: "item_14" });
        expect(events[8]![1]).toMatchObject({ id: "item_14", content: { content: [{ type: "text", text: '{"id":"trimmed"}' }] } });
      });

      it("reads the pages from the new rollout records when the stream has none", () => {
        const rollout = createRolloutReader(codexHome);
        const pages = rollout.pagesOf("01a198f3-964c-7cd1-a945-5aff4cc6a2b1", "exec-b5e5aabb-3a19-4c9a-83f1-d213a3e2a49c");
        expect(pages?.map((page) => page.url)).toEqual(["https://www.letta.com/pricing", "https://mem0.ai/"]);
        expect(pages?.[0]!.snippet).toBeNull();
      });
    });

    /** Not from a real run: codex 0.166.0 printed no other item type in run_logs. The shape is exec_events.rs's todo_list. */
    it("records an item type it does not know as a tool call under that type, and leaves reasoning out", () => {
      const events: [string, Record<string, unknown>][] = [];
      const p = createCodexStreamParser((kind, data) => events.push([kind, data]));
      p.feed('{"type":"item.completed","item":{"id":"item_3","type":"todo_list","items":[{"text":"Read the task","completed":true}]}}\n');
      p.feed('{"type":"item.completed","item":{"id":"item_4","type":"reasoning","text":"**Planning the search**"}}\n');
      expect(events).toEqual([["tool_use", { tool: "todo_list", input: { items: [{ text: "Read the task", completed: true }] } }]]);
    });
  });
});
