"use client";

import { RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { Badge, Button } from "@hindsight-os/ui";
import { useAgents } from "@/lib/api/agents";
import { useErrorToast } from "@/lib/api/errors";
import { useConnectionGrants, useRefreshToolCatalog, useToolCatalog, useToolConnection } from "@/lib/api/tool-access";
import { Link } from "@/i18n/navigation";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { CatalogTable } from "@/components/apps/catalog-table";
import { ConnectionGrants } from "@/components/apps/connection-grants";
import { useCompany } from "@/components/company-context";
import { ErrorState } from "@/components/error-state";
import { companyHref } from "@/components/nav-items";
import { TableSkeleton } from "@/components/page-skeleton";
import { AuditTable } from "@/components/tools/audit-table";

const HEALTH_TONE = { healthy: "success", degraded: "warning", failed: "destructive", missing_secret: "warning", unchecked: "neutral" } as const;

/**
 * One connection, and the two questions an operator has about it: what can this reach, and who is it for.
 * Refreshing says what changed in a sentence rather than leaving two lists to be compared by eye.
 */
export function ConnectionDetail({ connectionId }: { connectionId: string }) {
  const company = useCompany();
  const t = useTranslations("apps");
  const tt = useTranslations("tools");
  const toastError = useErrorToast();
  const connection = useToolConnection(company.id, connectionId);
  const catalog = useToolCatalog(company.id, connectionId);
  const grants = useConnectionGrants(company.id, connectionId);
  const agents = useAgents(company.id);
  const refresh = useRefreshToolCatalog(company.id, connectionId);

  if (connection.isPending) return <PageContainer>{<TableSkeleton rows={4} />}</PageContainer>;
  if (connection.error)
    return (
      <PageContainer>
        <ErrorState error={connection.error} onRetry={() => void connection.refetch()} />
      </PageContainer>
    );

  const data = connection.data;
  const changed = refresh.data;
  const missingKey = data.health === "missing_secret" ? data.credentialKeys[0] : undefined;

  return (
    <PageContainer>
      <Link href={companyHref(company.slug, "apps")} className="text-[13px] text-muted-foreground underline-offset-4 hover:underline">
        {t("back")}
      </Link>
      <PageHeader
        title={data.name}
        description={data.description}
        actions={
          <Button variant="outline" size="sm" onClick={() => refresh.mutate(undefined, { onError: (err) => toastError(err) })} disabled={refresh.isPending}>
            <RefreshCw />
            {t("refresh")}
          </Button>
        }
      />
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={HEALTH_TONE[data.health]}>{t(`health.${data.health}`)}</Badge>
        <span className="text-[12px] text-muted-foreground">{data.toolCount === 1 ? t("toolCountOne") : t("toolCount", { count: data.toolCount })}</span>
        {missingKey ? (
          <span className="flex flex-wrap items-center gap-1.5 text-[13px]">
            <span className="text-danger">{t("missingSecret", { key: missingKey })}</span>
            <Link href={companyHref(company.slug, "secrets")} className="text-primary underline-offset-4 hover:underline">
              {t("addSecret")}
            </Link>
          </span>
        ) : null}
      </div>
      {changed ? (
        <p className="text-[13px] leading-[19px] text-muted-foreground">
          {changed.added === 0 && changed.changed === 0 && changed.removed === 0 ? t("refreshedNothing") : t("refreshed", { added: changed.added, changed: changed.changed, removed: changed.removed })}
        </p>
      ) : null}

      <section className="flex flex-col gap-3">
        <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("catalog.heading")}</h2>
        {catalog.isPending ? (
          <TableSkeleton rows={3} />
        ) : catalog.error ? (
          <ErrorState error={catalog.error} onRetry={() => void catalog.refetch()} />
        ) : (
          <CatalogTable companyId={company.id} connectionId={connectionId} entries={catalog.data} />
        )}
      </section>

      {grants.isPending ? <TableSkeleton rows={2} /> : grants.error ? <ErrorState error={grants.error} onRetry={() => void grants.refetch()} /> : <ConnectionGrants companyId={company.id} connectionId={connectionId} grants={grants.data} agents={agents.data ?? []} />}

      {/* The same audit component the Tools page shows company-wide, filtered to this connection. */}
      <section className="flex flex-col gap-3">
        <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{tt("audit.heading")}</h2>
        <AuditTable connectionId={connectionId} />
      </section>
    </PageContainer>
  );
}
