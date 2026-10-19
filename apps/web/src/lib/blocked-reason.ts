import type { BlockedReason } from "@hindsight-os/shared";
import messages from "@/messages/en.json";

type Catalog = { blocked: Record<string, string>; blockedFallback: Record<string, string> };
const catalog = messages as unknown as Catalog;

/**
 * The one place a reason code becomes words. Pure, so it can be used in server components and in tests;
 * the React hook in components/blocked-reason.tsx wraps it with next-intl for locale switching later.
 */
export function renderBlockedSentence(reason: BlockedReason): string {
  const template = catalog.blocked[reason.code] ?? reason.code;
  return template.replace(/\{(\w+)\}/g, (_match, key: string) => {
    const value = reason.params[key];
    if (value !== undefined) return String(value);
    return catalog.blockedFallback[key] ?? "";
  });
}
