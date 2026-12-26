import { BLOCKED_REASON_CODES, isNeedsYou } from "@hindsightai/shared";
import messages from "@/messages/en.json";
import { renderBlockedSentence } from "../../src/lib/blocked-reason";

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
  it("offers guidance that works even when the worker cannot change", () => {
    for (const code of ["task_locked", "run_incomplete", "retry_exhausted", "stranded", "awaiting_reply", "supervisor_retried_failed"] as const) {
      const text = renderBlockedSentence({ code, params: { agent: "Writer", attempts: 3, other: "Editor", detail: "Timeout" }, since: "2026-10-19T00:00:00.000Z" });
      expect(text).not.toMatch(/reassign/i);
      if (code === "awaiting_reply") expect(text).toMatch(/reply/i);
      if (code === "stranded") expect(text).toMatch(/comment/i);
    }
  });
  it("the time of a scheduled retry reads as a clock time, never as a machine instant", () => {
    const at = "2026-10-19T00:00:00.000Z";
    for (const code of ["adapter_failed", "provider_quota", "throttled", "upstream_error"] as const) {
      const sentence = renderBlockedSentence({ code, params: { agent: "Wren", detail: "502", retryAt: "2026-10-19T16:04:56.361Z" }, since: at });
      expect(sentence).toContain("Oct 19, 2026, 4:04 PM");
      expect(sentence).not.toContain("T16:04");
    }
    // P4a: the place a run was given would not start. The executor writes this code only in the branch that
    // scheduled a retry, and it names the place because the environment is resolved before the acquire that failed.
    expect(renderBlockedSentence({ code: "environment_unavailable", params: { agent: "Runner", environment: "Cloud", retryAt: "2026-10-19T16:04:56.361Z" }, since: at })).toContain("retries at Oct 19");
  });
  /**
   * Seen on a real task, in three places at once: the sentence under the title, the thread's activity line, and the
   * inbox row all read "Growth Lead is waiting for an answer: Which product should the pilot point at?." An agent
   * titles its question as a question, and the template adds the full stop every sentence here ends with.
   */
  it("does not end a sentence twice when the value brought its own punctuation", () => {
    const at = "2026-10-19T00:00:00.000Z";
    expect(renderBlockedSentence({ code: "question_pending", params: { agent: "Growth Lead", title: "Which product should the pilot point at?" }, since: at })).toBe(
      "Growth Lead is waiting for an answer: Which product should the pilot point at?",
    );
    // A title with no punctuation of its own still gets the sentence's.
    expect(renderBlockedSentence({ code: "question_pending", params: { agent: "Growth Lead", title: "Pick a headline" }, since: at })).toBe("Growth Lead is waiting for an answer: Pick a headline.");
    // Mid-sentence too: a detail that ends in a stop must not double it before the next clause.
    const mid = renderBlockedSentence({ code: "setup_invalid", params: { agent: "CEO", detail: "The model is not supported." }, since: at });
    expect(mid).toContain("not supported. Change its setup");
    expect(mid).not.toContain("..");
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

  /**
   * The same refusal, for an agent that set nothing of its own. "Change its setup on the agent page" would send the
   * operator to a page with an empty field and no explanation, which is what actually happened to one: a first run
   * died on a model Flywheel had never chosen. This sentence says where the value came from instead.
   */
  it("says where a refused setting came from when the agent page has nothing on it to change", () => {
    const at = "2026-10-19T00:00:00.000Z";
    expect(renderBlockedSentence({ code: "setup_invalid_default", params: { agent: "CEO", detail: "The 'gpt-5.5' model is not supported when using Codex with a ChatGPT account" }, since: at })).toBe(
      "CEO's coding tool refused its setup: The 'gpt-5.5' model is not supported when using Codex with a ChatGPT account. Nothing on its agent page chose this, so it came from the coding tool's own defaults. Set what it should use there, then start it again.",
    );
    const sentences = (messages as { blocked: Record<string, string> }).blocked;
    // It must not tell the operator to change something, which is the whole difference between the two.
    expect(sentences.setup_invalid_default).not.toMatch(/change its setup/i);
    // Both are the operator's: no number of retries fixes a setup, so neither may wait for the system.
    expect(sentences.setup_invalid_default).not.toMatch(/retr|automatic/i);
    expect(isNeedsYou({ code: "setup_invalid_default", params: {} })).toBe(true);
  });
  it("a failed run promises a retry only when it carries the time of one, and says what to do when it does not", () => {
    const at = "2026-10-19T00:00:00.000Z";
    const sentences = (messages as { blocked: Record<string, string> }).blocked;
    // The executor writes `adapter_failed` only in the branch that scheduled a retry (it always has `retryAt`), and
    // `run_incomplete` only in the branch that scheduled nothing, where no wording may suggest the system will act.
    expect(sentences.adapter_failed).toContain("{retryAt}");
    expect(sentences.run_incomplete).not.toMatch(/retr|automatic/i);
    expect(renderBlockedSentence({ code: "adapter_failed", params: { agent: "Writer", detail: "spawn codex ENOENT", retryAt: "2026-10-19T16:04:56.361Z", attempt: 1, max: 3 }, since: at })).toBe(
      "The last run could not start: spawn codex ENOENT. It retries at Oct 19, 2026, 4:04 PM.",
    );
    expect(renderBlockedSentence({ code: "run_incomplete", params: { agent: "Writer", detail: "Reached max turns (1)", attempts: 1 }, since: at })).toBe(
      "Writer's last run stopped partway through and will not start again on its own: Reached max turns (1). Start it again or change its setup.",
    );
  });
  it("a claim the scheduler gave up on says so, and asks for the one thing that restarts it", () => {
    const sentences = (messages as { blocked: Record<string, string> }).blocked;
    // The scheduler writes `admission_lock` only once its claim attempts are spent (apps/server/src/runtime/scheduler.ts); while the
    // wake is still pending it writes nothing, so this sentence may neither promise a retry nor appear before the system is done trying.
    expect(sentences.admission_lock).not.toMatch(/retr|automatic|shortly/i);
    expect(renderBlockedSentence({ code: "admission_lock", params: { agent: "Writer", attempts: 3 }, since: "2026-10-19T00:00:00.000Z" })).toBe(
      "Writer could not be started after 3 tries and will not be tried again on its own. Start it from its page.",
    );
  });
  it("every sentence that shows `{detail}` still reads as one sentence when the server could not extract a message", () => {
    const sentences = (messages as { blocked: Record<string, string> }).blocked;
    const withDetail = BLOCKED_REASON_CODES.filter((code) => sentences[code]?.includes("{detail}"));
    expect(withDetail).toEqual(["agent_error", "adapter_failed", "run_incomplete", "retry_exhausted", "agent_blocked", "setup_invalid", "setup_invalid_default", "supervisor_retried_failed"]);
    // The server drops machine output rather than passing it as a param (apps/server/src/runtime/detail.ts), so every one of these renders without it.
    for (const code of withDetail) {
      const sentence = renderBlockedSentence({ code, params: { agent: "Engineer", attempts: 3 }, since: "2026-10-19T00:00:00.000Z" });
      expect(sentence).toContain("no reason was given");
      expect(sentence).not.toContain("{");
    }
  });

  /**
   * A blocker is a stored row. Adding `{cap}` to the daily-limit sentences turned every blocker already written
   * into "has spent its daily limit of $." on the Boss's agents page.
   */
  it("tells it the plainer way when the stored row has no number for the sentence", () => {
    const since = "2026-10-25T19:00:00.000Z";
    expect(renderBlockedSentence({ code: "daily_cost_cap", params: { agent: "Guide Writer", cap: 5 }, since })).toBe("Guide Writer has spent its daily limit of $5. Work starts again tomorrow, or when you raise the limit on the agent's page.");
    expect(renderBlockedSentence({ code: "daily_cost_cap", params: { agent: "Guide Writer" }, since })).toBe("Guide Writer has spent its daily limit. Work starts again tomorrow, or when you raise the limit on the agent's page.");
    expect(renderBlockedSentence({ code: "daily_run_cap", params: { agent: "Guide Writer" }, since })).toBe("Guide Writer has reached its daily run limit. Work starts again tomorrow, or when you raise the limit on the agent's page.");
  });
});

describe("the sentence of a block the team clears", () => {
  /** Walk of 2026-11-03: a block that names nobody to act left the person to guess who would clear it. */
  it("names the lead the block went to, and reads as before without one", () => {
    const since = "2026-11-03T20:20:42.000Z";
    expect(renderBlockedSentence({ code: "agent_blocked", params: { agent: "Reviewer", detail: "The draft must go back to Draft", lead: "Editor" }, since })).toBe("Reviewer is blocked: The draft must go back to Draft. Editor is asked to clear it.");
    expect(renderBlockedSentence({ code: "agent_blocked", params: { agent: "Writer", detail: "I need the brand guide" }, since })).toBe("Writer is blocked: I need the brand guide.");
  });
});
