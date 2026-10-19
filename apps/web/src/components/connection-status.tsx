"use client";

import { useTranslations } from "next-intl";
import { Badge, Skeleton } from "@hindsight-os/ui";
import { useHealth } from "@/lib/api/health";

function DependencyBadge({ label, ok, latencyMs, down }: { label: string; ok: boolean; latencyMs: number; down: string }) {
  return (
    <Badge variant={ok ? "success" : "destructive"} dot>
      {label} · {ok ? `${latencyMs}ms` : down}
    </Badge>
  );
}

/** Live dependency badges from the shared 30-second health poll; shown on the settings Memory card (spec §8 "Hindsight connection status"). */
export function ConnectionStatus() {
  const t = useTranslations("health");
  const { data, error, isPending } = useHealth();
  if (isPending) return <Skeleton className="h-5 w-48" />;
  if (error || !data) {
    return (
      <Badge variant="destructive" dot>
        {t("apiDown")}
      </Badge>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <DependencyBadge label={t("postgres")} ok={data.postgres.ok} latencyMs={data.postgres.latencyMs} down={t("down")} />
      <DependencyBadge label={t("hindsight")} ok={data.hindsight.ok} latencyMs={data.hindsight.latencyMs} down={t("down")} />
      <span className="font-mono text-[11px] text-muted-foreground">{data.hindsight.url}</span>
    </div>
  );
}
