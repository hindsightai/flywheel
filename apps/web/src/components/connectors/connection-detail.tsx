"use client";

import { RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Badge, Button, Label, Switch } from "@hindsight-os/ui";
import { useAgents } from "@/lib/api/agents";
import { useErrorToast } from "@/lib/api/errors";
import { useConnectionGrants, usePatchToolConnection, useRefreshToolCatalog, useToolCatalog, useToolConnection } from "@/lib/api/tool-access";
import { Link } from "@/i18n/navigation";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { BrowserSettingsSection, browserProviderOf } from "@/components/connectors/browser-settings-section";
import { CatalogTable } from "@/components/connectors/catalog-table";
import { ConnectionGrants } from "@/components/connectors/connection-grants";
import { ConnectionScope } from "@/components/connectors/connection-scope";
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
  const t = useTranslations("connectors");
  const tt = useTranslations("tools");
  const toastError = useErrorToast();
  const connection = useToolConnection(company.id, connectionId);
  const catalog = useToolCatalog(company.id, connectionId);
  const grants = useConnectionGrants(company.id, connectionId);
  const agents = useAgents(company.id);
  const refresh = useRefreshToolCatalog(company.id, connectionId);
  const patch = usePatchToolConnection(company.id, connectionId);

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
      <Link href={companyHref(company.slug, "connectors")} className="text-[13px] text-muted-foreground underline-offset-4 hover:underline">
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
        {/*
          A connection is created as a draft and disabled, so that nothing can call it before its catalog has been
          read and the operator has looked at what it can reach. This is where that ends — one switch, and the
          sentence beside it says what the answer means rather than leaving "enabled" to be inferred.
        */}
        <span className="flex items-center gap-2">
          <Switch
            id="connection-enabled"
            checked={data.enabled}
            disabled={patch.isPending}
            onCheckedChange={(next) =>
              patch.mutate(
                { enabled: next, status: next ? "active" : "disabled" },
                { onSuccess: (row) => toast.success(next ? t("turnedOn", { name: row.name }) : t("turnedOff", { name: row.name })), onError: (err) => toastError(err) },
              )
            }
          />
          <Label htmlFor="connection-enabled" className="text-[13px] text-foreground">
            {t("on")}
          </Label>
        </span>
        <Badge variant={HEALTH_TONE[data.health]}>{t(`health.${data.health}`)}</Badge>
        <span className="text-[12px] text-muted-foreground">{data.toolCount === 1 ? t("toolCountOne") : t("toolCount", { count: data.toolCount })}</span>
        {missingKey ? (
          <span className="flex flex-wrap items-center gap-1.5 text-[13px]">
            <span className="text-danger-text">{t("missingSecret", { key: missingKey })}</span>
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

      {browserProviderOf(data) ? <BrowserSettingsSection companyId={company.id} connectionId={connectionId} provider={browserProviderOf(data)!} /> : null}

      {/* Who can use each tool of the connection. Beside the grants, which say what each agent may call. */}
      <ConnectionScope companyId={company.id} connectionId={connectionId} />

      {grants.isPending ? <TableSkeleton rows={2} /> : grants.error ? <ErrorState error={grants.error} onRetry={() => void grants.refetch()} /> : <ConnectionGrants companyId={company.id} connectionId={connectionId} grants={grants.data} agents={agents.data ?? []} />}

      {/* The same audit component the Tools page shows company-wide, filtered to this connection. */}
      <section className="flex flex-col gap-3">
        <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{tt("audit.heading")}</h2>
        <AuditTable connectionId={connectionId} />
      </section>
    </PageContainer>
  );
}
