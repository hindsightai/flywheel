import { readFileSync } from "node:fs";
import { createClaudeStreamParser, parseResetTime } from "../../../src/adapters/claude-local/parse";

const fixture = readFileSync(new URL("./__fixtures__/stream.jsonl", import.meta.url), "utf8");

describe("claude stream-json parser", () => {
  it.each(["event", "terminal"])("uses the provider's absolute weekly reset from the %s even when the message only names an hour", source => {
    const parser = createClaudeStreamParser(() => {});
    const info = { status: "rejected", rateLimitType: "seven_day", resetsAt: 1796655600 };
    if (source === "event") parser.feed(JSON.stringify({ type: "rate_limit_event", rate_limit_info: info }) + "\n");
    parser.feed(JSON.stringify({ type: "result", is_error: true, result: "You've hit your weekly limit · resets 3pm (UTC)",
      ...(source === "terminal" && { api_error_params: { rate_limit_info: info } }) }) + "\n");
    expect(parser.result()).toMatchObject({ failureCode: "provider_quota", providerResetAt: "2026-12-07T15:00:00.000Z",
      retryNotBefore: new Date("2026-12-07T15:00:00Z") });
  });

  it("reads session id and model from init, text and tool use from assistant records, and totals from result", () => {
    const events: unknown[] = [];
    const p = createClaudeStreamParser((kind, data) => events.push([kind, data]));
    for (const line of fixture.split("\n")) p.feed(`${line}\n`);
    const r = p.result();
    expect(r.sessionId).toBe("2a48f336-5708-440b-ac15-e465e9c77e10");
    expect(r.model).toBe("claude-fable-5-1");
    expect(r.apiKeySource).toBe("none");
    expect(r.usage).toEqual({ inputTokens: 900, outputTokens: 80, cachedInputTokens: 300, cacheWriteTokens: 300, model: "claude-fable-5-1", provider: "anthropic", billing: "subscription" });
    expect(r.costCents).toBe(4); // 0.0373 USD rounds to 4 cents
    expect(r.summary).toBe("Posted the hook as a comment.");
    expect(r.isError).toBe(false);
    expect(r.numTurns).toBe(3);
    expect(events.map((e) => (e as [string])[0])).toEqual(["system", "assistant", "tool_use", "tool_result", "assistant", "usage"]);
  });
  /**
   * The CLI gives 2 sets of counts in a result record. `modelUsage` and `total_cost_usd` count the whole session, so
   * a resumed run repeats the counts of the runs before it. `model_usage_since_last_result` counts the calls since the
   * result record before. On 2026-11-27 a run of 3 turns stored 70,084 output tokens and 86 cents: 68,860 and 76
   * were of the run before it. The fixtures are the result records of that walk, with a short `result`.
   */
  it("stores the usage of a resumed run only, and its model is the 1 model that the run called", () => {
    const p = createClaudeStreamParser(() => {});
    p.feed(readFileSync(new URL("./__fixtures__/resumed-result.jsonl", import.meta.url), "utf8"));
    const r = p.result();
    expect(r.usage).toMatchObject({ inputTokens: 10, outputTokens: 1224, cachedInputTokens: 348565, cacheWriteTokens: 12988, model: "claude-sonnet-5-5" });
    expect(r.costCents).toBe(10); // 0.0990685 USD
  });
  it("adds the counts of each result record of 1 run", () => {
    const events: Array<Record<string, unknown>> = [];
    const p = createClaudeStreamParser((kind, data) => void (kind === "usage" && events.push(data)));
    p.feed(readFileSync(new URL("./__fixtures__/resumed-three-results.jsonl", import.meta.url), "utf8"));
    const r = p.result();
    // The session total is 61,135 output tokens of the first model and 4.62 USD. The run before used 4,938 and 0.80.
    expect(r.usage).toMatchObject({ outputTokens: 56197 + 148234, model: "mixed" });
    expect(r.costCents).toBe(382);
    expect(events).toHaveLength(3);
    expect(events[2]).toMatchObject({ outputTokens: 56197 + 148234 });
    expect(Number(events[2]!.costUsd)).toBeCloseTo(3.8229, 3);
  });
  it("reads the size of the session from the last API call, and no compaction", () => {
    const p = createClaudeStreamParser(() => {});
    for (const line of fixture.split("\n")) p.feed(`${line}\n`);
    // msg_03HookC: 0 new input, 300 read from cache, 0 written.
    expect(p.result()).toMatchObject({ contextTokens: 300, compacted: false });
  });
  it("marks a run in which the CLI compacted the conversation", () => {
    const p = createClaudeStreamParser(() => {});
    p.feed(`${JSON.stringify({ type: "system", subtype: "compact_boundary", session_id: "2a48f336-5708-440b-ac15-e465e9c77e10", compact_metadata: { trigger: "auto", pre_tokens: 190000 } })}\n`);
    expect(p.result().compacted).toBe(true);
  });
  /**
   * `apiKeySource: "none"` is the CLI saying the user's own login paid for this run. Every run event on the
   * Boss's instance says it, and each was booked at an API list price he was never charged.
   */
  it("reads the user's own login as a subscription, from the fixture's own init record", () => {
    expect(fixture).toContain('"apiKeySource":"none"');
    const p = createClaudeStreamParser(() => {});
    for (const line of fixture.split("\n")) p.feed(`${line}\n`);
    expect(p.result().usage).toMatchObject({ billing: "subscription" });
  });
  it("reads a named key as billed by the API", () => {
    const p = createClaudeStreamParser(() => {});
    for (const line of fixture.replace('"apiKeySource":"none"', '"apiKeySource":"ANTHROPIC_API_KEY"').split("\n")) p.feed(`${line}\n`);
    expect(p.result().usage).toMatchObject({ billing: "api" });
  });
  it("reports no billing when the init record names no key source", () => {
    const p = createClaudeStreamParser(() => {});
    for (const line of fixture.replace(',"apiKeySource":"none"', "").split("\n")) p.feed(`${line}\n`);
    expect(p.result().usage).toMatchObject({ billing: null });
  });
  it("handles chunk boundaries inside a line", () => {
    const p = createClaudeStreamParser(() => {});
    const [a, b] = ['{"type":"system","subtype":"init","session_id":"s1"', ',"model":"m"}\n'];
    p.feed(a);
    p.feed(b);
    expect(p.result().sessionId).toBe("s1");
  });
  it("classifies failures: not logged in → auth_required, rate limit → provider_quota with the reset time, overloaded → transient, max turns, a refused request → setup_invalid", () => {
    const err = (text: string, extra = "", subtype = "success") => {
      const p = createClaudeStreamParser(() => {});
      p.feed(`{"type":"result","subtype":${JSON.stringify(subtype)},"is_error":true,"result":${JSON.stringify(text)},"terminal_reason":"api_error","session_id":"s"${extra}}\n`);
      return p.result();
    };
    expect(err("Not logged in · Please run /login").failureCode).toBe("auth_required");
    const quota = err("You've hit your usage limit. Your limit will reset at 7pm (UTC).");
    expect(quota.failureCode).toBe("provider_quota");
    expect(quota.retryNotBefore).not.toBeNull();
    expect(err("API Error: 529 Overloaded").failureCode).toBe("transient_upstream");
    expect(err("Reached max turns (1)", ',"num_turns":1').failureCode).toBe("max_turns");
    expect(err("something else").failureCode).toBe("adapter_failed");
    // The subtype carries the reason when the text does not; api_error_status decides first when present.
    expect(err("", ',"num_turns":1', "error_max_turns").failureCode).toBe("max_turns");
    expect(err("something else", ',"api_error_status":401').failureCode).toBe("auth_required");
    expect(err("Model access denied", ',"api_error_status":403').failureCode).toBe("setup_invalid");
    expect(err("Failed to authenticate: this login reached its time limit and cannot be renewed. Run claude auth login").failureCode).toBe("auth_required");
    expect(err("API key has expired").failureCode).toBe("auth_required");
    expect(err("something else", ',"api_error_status":429').failureCode).toBe("provider_quota");
    expect(err("something else", ',"api_error_status":529').failureCode).toBe("transient_upstream");
    expect(err("something else", ',"api_error_status":503').failureCode).toBe("transient_upstream");
    expect(err("Not logged in", ',"api_error_status":500').failureCode).toBe("transient_upstream"); // the status wins over the words
    // A request the provider refuses identically every time: the agent's setup, never a retry.
    expect(err("something else", ',"api_error_status":400')).toMatchObject({ failureCode: "setup_invalid", retryNotBefore: null });
    expect(err("something else", ',"api_error_status":404').failureCode).toBe("setup_invalid");
    expect(err("The 'opus-9' model is not supported when using Claude with this account.").failureCode).toBe("setup_invalid");
    expect(err("x").records).toBe(1);
  });
});

/**
 * When the limit actually lifts.
 *
 * This killed a live company. The pattern required the word "at", and the harness prints
 * "You've hit your session limit · resets 8:40am (America/Denver)". Nothing matched, so the stall
 * fell back to one hour while the limit had 1h49m left. The retry failed, and three of those ended
 * five tasks for good on a stall that would have cleared itself.
 */
describe("parseResetTime", () => {
  // 06:51 in Denver, 12:51 UTC.
  const now = new Date("2026-10-26T12:51:00Z");

  it("reads the message the harness really prints, in the zone it names", () => {
    expect(parseResetTime("You've hit your session limit · resets 8:40am (America/Denver)", now).toISOString()).toBe("2026-10-26T14:40:00.000Z");
  });

  it("keeps reading the forms with 'at', and takes UTC when no zone is named", () => {
    expect(parseResetTime("reset at 7pm (UTC)", now).toISOString()).toBe("2026-10-26T19:00:00.000Z");
    expect(parseResetTime("resets at 19:30", now).toISOString()).toBe("2026-10-26T19:30:00.000Z");
  });

  it("reads a zone whose offset is not the one it had yesterday", () => {
    // British Summer Time ended on 25 October 2026, so London is UTC+0 on the 26th.
    expect(parseResetTime("resets 3:15pm (Europe/London)", now).toISOString()).toBe("2026-10-26T15:15:00.000Z");
  });

  it("takes tomorrow when the time has gone, and one hour when the message gives none", () => {
    expect(parseResetTime("resets 6:00am (America/Denver)", now).toISOString()).toBe("2026-10-27T12:00:00.000Z");
    expect(parseResetTime("usage limit reached", now).toISOString()).toBe("2026-10-26T13:51:00.000Z");
  });

  it("falls back to UTC for a zone this runtime does not know, rather than throwing on every later stall", () => {
    // 09:00 UTC has already gone at 12:51, so it rolls to tomorrow, which is the UTC reading and not the Denver one.
    expect(parseResetTime("resets 9:00am (Mars/Olympus)", now).toISOString()).toBe("2026-10-27T09:00:00.000Z");
  });

  /** Task 8.1 (V1). The two lines are from run 01a18ade-29bd in run_logs. The result text is cut to 600 characters. */
  it("records a WebSearch call and its result, and a block type it does not know under that type", () => {
    const lines = readFileSync(new URL("./__fixtures__/web-search.jsonl", import.meta.url), "utf8");
    const events: [string, Record<string, unknown>][] = [];
    const p = createClaudeStreamParser((kind, data) => events.push([kind, data]));
    for (const line of lines.split("\n")) p.feed(`${line}\n`);
    expect(events.map((e) => e[0])).toEqual(["tool_use", "tool_result"]);
    expect(events[0]![1]).toEqual({ tool: "WebSearch", id: "toolu_01BZgTAbbCqv4tBftMMhQP86", input: { query: "ASD-STE100 Simplified Technical English" } });
    expect(String(events[1]![1].content)).toContain("https://en.wikipedia.org/wiki/Simplified_Technical_English");
    events.length = 0;
    p.feed('{"type":"assistant","message":{"content":[{"type":"thinking","thinking":"x"},{"type":"server_tool_use","id":"srvtoolu_1","name":"web_search","input":{"query":"q"}},{"type":"web_search_tool_result","tool_use_id":"srvtoolu_1","content":[]}]}}\n');
    expect(events).toEqual([
      ["tool_use", { tool: "web_search", id: "srvtoolu_1", input: { query: "q" } }],
      ["tool_use", { tool: "web_search_tool_result", input: { tool_use_id: "srvtoolu_1", content: [] } }],
    ]);
  });
});
