"use client";

import { useTranslations } from "next-intl";
import { blockedKind, stoppedFor, type BlockedReason } from "@hindsight-os/shared";
import { Badge, cn, type BadgeProps } from "@hindsight-os/ui";

const TONE: Record<ReturnType<typeof blockedKind>, BadgeProps["variant"]> = {
  needs_decision: "destructive",
  agent_stopped: "warning",
  budget: "warning",
  setup: "warning",
  waiting: "neutral",
};

/**
 * What kind of stop this is, and how long it has been one.
 *
 * The pair is the point. A list of forty full sentences is a list nobody scans, so a row gets the kind — five
 * words, the same next move inside each — and the duration, which is the number that answers "which of these do
 * I open first". The sentence still exists and still says everything; it belongs on the task, where the strip
 * now keeps it pinned.
 *
 * The duration is rendered from `since` on the client, so it is right whenever the page is looked at rather than
 * right when the row was fetched.
 */
export function BlockedPill({ reason, className }: { reason: BlockedReason | null; className?: string | undefined }) {
  const t = useTranslations("inbox.blocked");
  if (!reason) return null;
  const kind = blockedKind(reason.code);
  const { unit, value } = stoppedFor(reason.since);
  return (
    <span className={cn("flex shrink-0 items-center gap-1.5", className)}>
      <Badge variant={TONE[kind]} data-blocked-kind={kind}>
        {t(`kind.${kind}`)}
      </Badge>
      {/* Not a badge: it is a measurement beside a label, and two badges read as two labels. */}
      <span className="whitespace-nowrap text-[11px] tabular-nums text-muted-foreground" title={t(`stoppedTitle.${unit}`, { value })}>
        {t(`stopped.${unit}`, { value })}
      </span>
    </span>
  );
}
