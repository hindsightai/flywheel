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
  /*
   * What it is waiting on, where it is waiting.
   *
   * The cause already names it — a `dependency` carries `blocker: "HCECG-2, HCECG-3"` — and the pill dropped it,
   * so a board of nine blocked cards read as nine identical "Waiting" chips beside a stopwatch. Nobody could see
   * what any of them wanted, which was moving, or which one was the constraint. The identifiers are short and
   * they are the whole answer, so they go on the badge.
   */
  const blocker = typeof reason.params.blocker === "string" && reason.params.blocker.trim() !== "" ? reason.params.blocker : null;
  // The other way a card waits: its agent is mid-run on something else. The board said "Waiting" for that too,
  // which is how five cards queued behind a busy agent looked the same as nine queued behind a dependency.
  const busyWith = !blocker && (reason.code === "slot_full" || reason.code === "deferred") && typeof reason.params.agent === "string" ? reason.params.agent : null;
  return (
    <span className={cn("flex shrink-0 items-center gap-1.5", className)}>
      <Badge variant={TONE[kind]} data-blocked-kind={kind} data-blocker={blocker ?? undefined} title={blocker ? t("waitingOnTitle", { blocker }) : busyWith ? t("agentBusyTitle", { agent: busyWith }) : undefined}>
        {blocker ? t("waitingOn", { blocker }) : busyWith ? t("agentBusy", { agent: busyWith }) : t(`kind.${kind}`)}
      </Badge>
      {/* Not a badge: it is a measurement beside a label, and two badges read as two labels. */}
      <span className="whitespace-nowrap text-[11px] tabular-nums text-muted-foreground" title={t(`stoppedTitle.${unit}`, { value })}>
        {t(`stopped.${unit}`, { value })}
      </span>
    </span>
  );
}
