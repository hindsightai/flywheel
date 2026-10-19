"use client";

import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { AnnouncementBanner, Badge, Skeleton } from "@hindsight-os/ui";
import { HealthResponse } from "@hindsight-os/shared";

/** Same-origin via the Next rewrite in next.config.ts, so no CORS is needed. */
export const HEALTH_URL = "/api/v1/health";

async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch(HEALTH_URL, { cache: "no-store" });
  if (!res.ok) throw new Error(`Health request failed with ${res.status}`);
  return HealthResponse.parse(await res.json());
}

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
  const { data, error, isPending } = useQuery({ queryKey: ["health"], queryFn: fetchHealth, refetchInterval: 30_000 });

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
