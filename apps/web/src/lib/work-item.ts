import type { CaseAsk } from "@hindsight-os/shared";

/**
 * What a work item asks for, in one word.
 *
 * Three kinds from two verbs. A `decide` is a question. A `do` that names a page is an account to connect, and
 * the product opens its own browser on it. Any other `do` is a job somewhere else that only a person can finish.
 *
 * One rule, read by the queue card and by the work item screen, so the badge and the screen never disagree.
 */
export type AskKind = "decide" | "connect" | "do";

export function askKind(ask: CaseAsk | null): AskKind | null {
  if (!ask) return null;
  if (ask.verb === "decide") return "decide";
  return pageOf(ask) ? "connect" : "do";
}

/** The page a `do` names, if it names one. Null for a decide and for a job with no page. */
export function pageOf(ask: CaseAsk | null): string | null {
  if (!ask || ask.verb !== "do") return null;
  const match = /https?:\/\/[^\s)]+/.exec(ask.instruction);
  if (!match) return null;
  try {
    return new URL(match[0]).toString();
  } catch {
    return null;
  }
}
