"use client";

import { AlertCircle, Hourglass } from "lucide-react";
import { isNeedsYou, type BlockedReason } from "@hindsight-os/shared";
import { cn } from "@hindsight-os/ui";
import { renderBlockedSentence } from "@/lib/blocked-reason";

/** The one sentence. Causes only the operator can clear get the alert icon and the warning tone; runtime-handled causes the hourglass and muted tone. */
export function BlockedReasonLine({ reason, className }: { reason: BlockedReason | null; className?: string | undefined }) {
  if (!reason) return null;
  const needsYou = isNeedsYou(reason);
  const Icon = needsYou ? AlertCircle : Hourglass;
  return (
    <p role="status" data-blocked-code={reason.code} className={cn("flex items-start gap-1.5 text-[12px] leading-[17px]", needsYou ? "text-warning-text" : "text-muted-foreground", className)}>
      <Icon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <span>{renderBlockedSentence(reason)}</span>
    </p>
  );
}
