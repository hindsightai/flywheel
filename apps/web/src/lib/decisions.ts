import { toolDisplayName, toolNamesInWords, type BlockedReasonParams, type InboxSentenceKey } from "@hindsight-os/shared";
import messages from "@/messages/en.json";

type Catalog = { decisions: { sentence: Record<string, string>; agedYesterday: string; agedDays: string }; blockedFallback: Record<string, string> };
const catalog = messages as unknown as Catalog;

/**
 * The one place a decision becomes words, the twin of `renderBlockedSentence`. The server sends a key and params and
 * never a sentence, so the inbox, the page, and a later locale all read the same copy from `en.json`.
 */
export function renderDecisionSentence(decision: { sentence: InboxSentenceKey | string; params: BlockedReasonParams }): string {
  const template = catalog.decisions.sentence[decision.sentence] ?? decision.sentence;
  const sentence = template.replace(/\{(\w+)\}/g, (_match, key: string) => {
    const value = decision.params[key];
    // A tool is named in words, never by its own name.
    if (key === "tool" && typeof value === "string") return toolDisplayName(value);
    if (value !== undefined) return toolNamesInWords(String(value));
    return catalog.blockedFallback[key] ?? "";
  });
  const days = typeof decision.params.days === "number" ? decision.params.days : 0;
  // Written as two keys, not an ICU plural: the test mock does not evaluate plurals (Conventions).
  if (days === 1) return `${sentence} ${catalog.decisions.agedYesterday}`;
  if (days > 1) return `${sentence} ${catalog.decisions.agedDays.replace("{days}", String(days))}`;
  return sentence;
}
