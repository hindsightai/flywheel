"use client";

import { useTranslations } from "next-intl";
import { AnnouncementBanner, Badge, Skeleton } from "@hindsight-os/ui";
import { useHealth } from "@/lib/api/health";

function DependencyBadge({ label, ok, latencyMs }: { label: string; ok: boolean; latencyMs: number }) {
  return (
    <Badge variant={ok ? "success" : "destructive"} dot>
      {label} · {ok ? `${latencyMs}ms` : "down"}
    </Badge>
  );
}

/** Live status of the API's dependencies, polled every 30 seconds. */
export function HealthStatus() {
  const t = useTranslations("health");
  const { data, error, isPending } = useHealth();

  if (isPending) return <Skeleton className="h-6 w-64" />;

  if (error || !data) {
    return <AnnouncementBanner tone="warning" title={t("apiDown")} description={t("apiDownHint")} className="rounded-xl" />;
  }

  return (
    <div className="flex flex-col gap-3">
      {!data.hindsight.ok ? (
        <AnnouncementBanner tone="warning" title={t("hindsightDown")} description={data.hindsight.error} className="rounded-xl" />
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <DependencyBadge label="Postgres" ok={data.postgres.ok} latencyMs={data.postgres.latencyMs} />
        <DependencyBadge label="Hindsight" ok={data.hindsight.ok} latencyMs={data.hindsight.latencyMs} />
        <span className="text-[11px] text-muted-foreground">{data.hindsight.url}</span>
      </div>
    </div>
  );
}
