import { toolDisplayName, toolNamesInWords, type BlockedReason } from "@hindsight-os/shared";
import messages from "@/messages/en.json";
import { formatDateTime } from "./format";

type Catalog = { blocked: Record<string, string>; blockedFallback: Record<string, string>; blockedWithout: Record<string, string> };
const catalog = messages as unknown as Catalog;
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

/**
 * The one place a reason code becomes words. Pure, so it can be used in server components and in tests;
 * the React hook in components/blocked-reason.tsx wraps it with next-intl for locale switching later.
 */
export function renderBlockedSentence(reason: BlockedReason): string {
  /*
   * A blocker is a stored row, so its params are whatever the code wrote the day it was written.
   *
   * Adding `{cap}` to the two daily-limit sentences turned every blocker already in the database into "has spent
   * its daily limit of $." — the placeholder had no value and no fallback word, so the sentence kept the currency
   * sign and lost the number. A sentence that needs a value the row does not carry is told the plainer way.
   */
  const missing = (template: string) => [...template.matchAll(/\{(\w+)[,}]/g)].some(([, key]) => reason.params[key!] === undefined && catalog.blockedFallback[key!] === undefined);
  const template = missing(catalog.blocked[reason.code] ?? "") && catalog.blockedWithout[reason.code] ? catalog.blockedWithout[reason.code]! : (catalog.blocked[reason.code] ?? reason.code);
  // A count picks its noun: "1 subtask", "2 subtasks". The form is `{count, plural, one {…} other {…}}`, and `#` is the number.
  const counted = template.replace(/\{(\w+), plural, one \{([^}]*)\} other \{([^}]*)\}\}/g, (_match, key: string, one: string, other: string) => {
    const value = Number(reason.params[key]);
    return (value === 1 ? one : other).replace("#", String(reason.params[key] ?? ""));
  });
  const filled = counted.replace(/\{(\w+)\}/g, (_match, key: string) => {
    const value = reason.params[key];
    if (value === undefined) return catalog.blockedFallback[key] ?? "";
    // The time of a scheduled retry reaches the params as an instant; a sentence names a clock time, the way a run's own line does.
    if (key === "retryAt" && typeof value === "string" && ISO_INSTANT.test(value)) return formatDateTime(value);
    // A tool is named in words, never by its own name.
    if (key === "tool" && typeof value === "string") return toolDisplayName(value);
    // A title stored with a tool name in it reads in words too.
    return toolNamesInWords(String(value));
  });
  // Every sentence in the catalogue ends in a full stop, and some of them end with a value that brought its own
  // punctuation. An agent's question titled "Which product should the pilot point at?" rendered as "…point at?."
  // on the task, in the thread, and in the inbox. One mark wins: the value's, because it is the more specific.
  return filled.replace(/([?!.])\.(?=\s|$)/g, "$1");
}
