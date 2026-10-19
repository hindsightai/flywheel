import { BLOCKED_REASON_CODES } from "@hindsight-os/shared";
import messages from "@/messages/en.json";
import { renderBlockedSentence } from "./blocked-reason";

describe("blocked reason sentences", () => {
  it("has exactly one sentence per catalog code, each ending with a period and naming no internals", () => {
    const sentences = (messages as { blocked: Record<string, string> }).blocked;
    expect(Object.keys(sentences).sort()).toEqual([...BLOCKED_REASON_CODES].sort());
    // Jest's expect takes one argument, so the offending codes are collected and named in a single assertion.
    const notSentences = Object.entries(sentences).filter(([, sentence]) => !/\.$/.test(sentence)).map(([code]) => code);
    expect(notSentences).toEqual([]);
    const internals = Object.entries(sentences).filter(([, sentence]) => /heartbeat|bank|hindsight|wake|adapter|watchdog|idempot/i.test(sentence)).map(([code]) => code);
    expect(internals).toEqual([]);
  });
  it("fills placeholders and falls back to the agent's generic name", () => {
    expect(renderBlockedSentence({ code: "dependency", params: { blocker: "ACME-9" }, since: "2026-10-19T00:00:00.000Z" })).toBe("Blocked by ACME-9 until it is done.");
    expect(renderBlockedSentence({ code: "slot_full", params: {}, since: "2026-10-19T00:00:00.000Z" })).toBe("The agent is busy with another task; this one is queued behind it.");
  });
  it("a setup the coding tool refuses reads as one plain sentence, and degrades to plain words when there is no message to show", () => {
    const at = "2026-10-19T00:00:00.000Z";
    expect(renderBlockedSentence({ code: "setup_invalid", params: { agent: "Engineer", detail: "The 'gpt-5.5' model is not supported when using Codex with a ChatGPT account" }, since: at })).toBe(
      "Engineer's coding tool refused its setup: The 'gpt-5.5' model is not supported when using Codex with a ChatGPT account. Change its setup on the agent page, then start it again.",
    );
    expect(renderBlockedSentence({ code: "setup_invalid", params: { agent: "Engineer" }, since: at })).toBe("Engineer's coding tool refused its setup: no reason was given. Change its setup on the agent page, then start it again.");
  });
  it("every sentence that shows `{detail}` still reads as one sentence when the server could not extract a message", () => {
    const sentences = (messages as { blocked: Record<string, string> }).blocked;
    const withDetail = BLOCKED_REASON_CODES.filter((code) => sentences[code]?.includes("{detail}"));
    expect(withDetail).toEqual(["agent_error", "adapter_failed", "retry_exhausted", "agent_blocked", "setup_invalid"]);
    // The server drops machine output rather than passing it as a param (apps/server/src/runtime/detail.ts), so every one of these renders without it.
    for (const code of withDetail) {
      const sentence = renderBlockedSentence({ code, params: { agent: "Engineer", attempts: 3 }, since: "2026-10-19T00:00:00.000Z" });
      expect(sentence).toContain("no reason was given");
      expect(sentence).not.toContain("{");
    }
  });
});
