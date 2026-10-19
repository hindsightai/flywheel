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
});
