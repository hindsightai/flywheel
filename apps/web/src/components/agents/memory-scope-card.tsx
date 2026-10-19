"use client";

import { ExternalLink } from "lucide-react";
import { useTranslations } from "next-intl";
import { Badge, Card, CardContent, CardHeader, CardTitle, Skeleton } from "@hindsight-os/ui";
import { useApiErrorMessage } from "@/lib/api/errors";
import { useAgentMemory } from "@/lib/api/memory";
import { PropertyRow } from "@/components/context-pane";

/** Spec §7: read tags, write targets, default write tag, tag-filtered document count, bank id, link to the bank. Reads only GET .../agents/{id}/memory. */
export function MemoryScopeCard({ companyId, agentId }: { companyId: string; agentId: string }) {
  const t = useTranslations("agents.memory");
  const message = useApiErrorMessage();
  const memory = useAgentMemory(companyId, agentId);

  return (
    <Card data-testid="memory-scope-card">
      <CardHeader className="p-[21px] pb-0">
        <CardTitle className="text-[16px] leading-[22px]">{t("title")}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 p-[21px] pt-4">
        {memory.isPending ? (
          <div data-testid="card-skeleton" aria-busy="true" className="flex flex-col gap-2">
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        ) : memory.error ? (
          <div role="status" className="flex flex-col gap-1">
            <span className="text-[13px] font-medium text-warning">{t("unavailable")}</span>
            <span className="text-[12px] leading-[17px] text-muted-foreground">{message(memory.error)}</span>
            <span className="text-[12px] leading-[17px] text-muted-foreground">{t("unavailableHint")}</span>
          </div>
        ) : (
          <>
            <TagList label={t("readTags")} tags={memory.data.scope.readTags} />
            <TagList label={t("writeTargets")} tags={memory.data.scope.writeTargets} />
            <dl className="grid grid-cols-2 gap-3">
              <PropertyRow label={t("defaultWrite")}>
                <code className="font-mono text-[12px]">{memory.data.scope.defaultWriteTag}</code>
              </PropertyRow>
              <PropertyRow label={t("documents")}>
                <span className="tabular-nums">{memory.data.documents}</span>
              </PropertyRow>
              <PropertyRow label={t("bank")}>
                <code className="font-mono text-[12px]">{memory.data.bankId}</code>
              </PropertyRow>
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

function TagList({ label, tags }: { label: string; tags: string[] }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="text-[11px] font-medium text-muted-foreground">{label}</div>
      <div className="flex flex-wrap gap-1.5">
        {tags.map((tag) => (
          <Badge key={tag} variant="outline" className="font-mono">
            {tag}
          </Badge>
        ))}
      </div>
    </div>
  );
}
