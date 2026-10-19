"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { AnnouncementBanner } from "@hindsight-os/ui";
import { useHealth } from "@/lib/api/health";

/**
 * Spec §7: a dismissible banner when the memory service (Hindsight) is unreachable, from the 30-second health poll.
 * The copy names the consequence for the user and omits the technical reason; the reason still keys the dismissal,
 * so a new outage (or the API itself going away) shows again. An API outage is keyed on "api" alone: the stale
 * reason still in the query cache must not split it into two banners.
 */
export function HindsightBanner() {
  const t = useTranslations("health");
  const { data, error } = useHealth();
  const [dismissed, setDismissed] = useState<string | null>(null);

  const kind = error ? "api" : data && !data.hindsight.ok ? "memory" : null;
  const reason = data && !data.hindsight.ok ? data.hindsight.error : "";
  const key = kind === "api" ? "api" : kind ? `memory:${reason}` : null;

  useEffect(() => {
    if (key === null) setDismissed(null);
  }, [key]);

  if (key === null) return <span hidden data-testid="hindsight-banner-ok" />;
  if (dismissed === key) return null;
  return (
    <AnnouncementBanner
      tone="warning"
      title={kind === "api" ? t("apiDown") : t("memoryDown")}
      description={kind === "api" ? t("apiDownHint") : t("memoryDownHint")}
      onDismiss={() => setDismissed(key)}
    />
  );
}
