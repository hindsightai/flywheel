"use client";

import { Activity, Brain, ExternalLink, FileText, Sparkles } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Company } from "@hindsight-os/shared";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, StatTile } from "@hindsight-os/ui";
import { useApiErrorMessage } from "@/lib/api/errors";
import { useCompanyMemory } from "@/lib/api/memory";
import { formatDateTime } from "@/lib/format";
import { ConnectionStatus } from "@/components/connection-status";
import { PropertyRow } from "@/components/context-pane";
import { CardSkeleton } from "@/components/page-skeleton";

/** Spec §8: live bank stats from GET .../memory, the bank id, the connection status, and the Hindsight link when configured. */
export function MemoryCard({ company }: { company: Company }) {
  const t = useTranslations("settings.memory");
  const message = useApiErrorMessage();
  const memory = useCompanyMemory(company.id);
  const tile = "bg-muted/40 p-4";

  return (
    <Card data-testid="memory-card">
      <CardHeader className="p-[21px] pb-0">
        <CardTitle className="text-[16px] leading-[22px]">{t("heading")}</CardTitle>
        <CardDescription className="text-[13px] leading-[19px]">{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5 p-[21px] pt-4">
        <dl className="grid gap-4 sm:grid-cols-2">
          <PropertyRow label={t("bank")}>
            <code className="font-mono text-[12px]">{company.hindsightBankId ?? memory.data?.bankId ?? "—"}</code>
          </PropertyRow>
          <PropertyRow label={t("connection")}>
            <ConnectionStatus />
          </PropertyRow>
        </dl>
        {memory.isPending ? (
          <CardSkeleton className="h-24" />
        ) : memory.error ? (
          <div role="status" className="flex flex-col gap-1">
            <span className="text-[13px] font-medium text-warning">{t("unavailable")}</span>
            <span className="text-[12px] leading-[17px] text-muted-foreground">{message(memory.error)}</span>
            <span className="text-[12px] leading-[17px] text-muted-foreground">{t("unavailableHint")}</span>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
              <StatTile label={t("memories")} value={memory.data.memories} icon={<Brain />} iconBadgeClassName="bg-info/10 text-info" className={tile} />
              <StatTile label={t("documents")} value={memory.data.documents} icon={<FileText />} iconBadgeClassName="bg-chart-observations/10 text-chart-observations" className={tile} />
              <StatTile label={t("observations")} value={memory.data.observations} icon={<Activity />} iconBadgeClassName="bg-chart-semantic/10 text-chart-semantic" className={tile} />
              <StatTile label={t("mentalModels")} value={memory.data.mentalModels} icon={<Sparkles />} iconBadgeClassName="bg-chart-world/10 text-chart-world" className={tile} />
            </div>
            <dl className="grid gap-4 sm:grid-cols-3">
              <PropertyRow label={t("lastWrite")}>{memory.data.lastMemoryWriteAt ? formatDateTime(memory.data.lastMemoryWriteAt) : t("never")}</PropertyRow>
              <PropertyRow label={t("lastConsolidated")}>{memory.data.lastConsolidatedAt ? formatDateTime(memory.data.lastConsolidatedAt) : t("never")}</PropertyRow>
              <PropertyRow label={t("operations")}>{t("operationCounts", { pending: memory.data.pendingOperations, failed: memory.data.failedOperations })}</PropertyRow>
            </dl>
            {memory.data.hindsightUrl ? (
              <a href={memory.data.hindsightUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-[13px] font-medium text-primary hover:underline">
                <ExternalLink className="size-3.5" />
                {t("open")}
              </a>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}
