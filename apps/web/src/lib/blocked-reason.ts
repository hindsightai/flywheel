import type { BlockedReason } from "@hindsight-os/shared";
import messages from "@/messages/en.json";
import { formatDateTime } from "./format";

type Catalog = { blocked: Record<string, string>; blockedFallback: Record<string, string> };
const catalog = messages as unknown as Catalog;
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

/**
 * The one place a reason code becomes words. Pure, so it can be used in server components and in tests;
 * the React hook in components/blocked-reason.tsx wraps it with next-intl for locale switching later.
 */
export function renderBlockedSentence(reason: BlockedReason): string {
  const template = catalog.blocked[reason.code] ?? reason.code;
  const filled = template.replace(/\{(\w+)\}/g, (_match, key: string) => {
    const value = reason.params[key];
    if (value === undefined) return catalog.blockedFallback[key] ?? "";
    // The time of a scheduled retry reaches the params as an instant; a sentence names a clock time, the way a run's own line does.
    if (key === "retryAt" && typeof value === "string" && ISO_INSTANT.test(value)) return formatDateTime(value);
    return String(value);
  });
  // Every sentence in the catalogue ends in a full stop, and some of them end with a value that brought its own
  // punctuation. An agent's question titled "Which product should the pilot point at?" rendered as "…point at?."
  // on the task, in the thread, and in the inbox. One mark wins: the value's, because it is the more specific.
  return filled.replace(/([?!.])\.(?=\s|$)/g, "$1");
}
