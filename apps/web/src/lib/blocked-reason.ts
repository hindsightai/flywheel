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
  return template.replace(/\{(\w+)\}/g, (_match, key: string) => {
    const value = reason.params[key];
    if (value === undefined) return catalog.blockedFallback[key] ?? "";
    // The time of a scheduled retry reaches the params as an instant; a sentence names a clock time, the way a run's own line does.
    if (key === "retryAt" && typeof value === "string" && ISO_INSTANT.test(value)) return formatDateTime(value);
    return String(value);
  });
}
