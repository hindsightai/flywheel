"use client";

import { useState } from "react";
import { Server } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Environment } from "@hindsight-os/shared";
import { Badge, Button, cn } from "@hindsight-os/ui";
import { useEnvironmentCapabilities, useEnvironments } from "@/lib/api/environments";
import { formatDateTime } from "@/lib/format";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { TableSkeleton } from "@/components/page-skeleton";
import { EnvironmentCreateDialog } from "@/components/environments/environment-create-dialog";
import { EnvironmentDetail } from "@/components/environments/environment-detail";

const DRIVER_TONE = { local: "neutral", ssh: "info", sandbox: "default" } as const;

/**
 * Where this company's work runs. Three regions — the list, the selected one's detail, and the create dialog —
 * stacked at phone width and side by side once there is room.
 *
 * The one thing on this page nobody had to make is the first row: every company gets a `local` environment named
 * `Local` the moment it is created, marked as the default, and an operator who never opens this page sees no
 * change in behaviour at all. The badge on that row says what the default means, because "my agent has no
 * environment" is the question it answers.
 */
export function EnvironmentsPage() {
  const company = useCompany();
  const t = useTranslations("environments");
  const environments = useEnvironments(company.id);
  const capabilities = useEnvironmentCapabilities(company.id);
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const items = environments.data ?? [];
  // The first row is selected until the operator says otherwise, so the leases a sandbox is holding — the state
  // that costs money — is on screen rather than one click away.
  const selected = items.find((item) => item.id === chosenId) ?? items[0] ?? null;

  const providerName = (environment: Environment): string | null => {
    if (environment.provider === null) return null;
    return capabilities.data?.providers.find((candidate) => candidate.key === environment.provider)?.displayName ?? environment.provider;
  };

  return (
    <PageContainer>
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        actions={
          <Button variant="gradient" size="sm" onClick={() => setCreating(true)}>
            {t("add")}
          </Button>
        }
      />

      {environments.isPending ? (
        <TableSkeleton rows={2} />
      ) : environments.error ? (
        <ErrorState error={environments.error} onRetry={() => void environments.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState icon={Server} title={t("empty")} description={t("emptyHint")} />
      ) : (
        <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
          <ul aria-label={t("list")} className="flex min-w-0 flex-col gap-3">
            {items.map((environment) => {
              const name = providerName(environment);
              const chosen = selected?.id === environment.id;
              return (
                <li key={environment.id} className="min-w-0">
                  <button
                    type="button"
                    aria-current={chosen}
                    onClick={() => setChosenId(environment.id)}
                    className={cn(
                      "flex w-full min-w-0 flex-col items-start gap-2 rounded-[16px] border bg-card p-4 text-left transition-colors",
                      chosen ? "border-primary" : "border-border hover:border-primary/40",
                    )}
                  >
                    <span className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className="truncate text-[14px] font-medium">{environment.name}</span>
                      <Badge variant={DRIVER_TONE[environment.driver]}>{t(`driver.${environment.driver}`)}</Badge>
                      {name ? <Badge variant="outline">{name}</Badge> : null}
                      {environment.status === "disabled" ? <Badge variant="warning">{t("status.disabled")}</Badge> : null}
                    </span>
                    {environment.isDefault ? <span className="text-[12px] leading-[17px] text-muted-foreground">{t("default")}</span> : null}
                    <span className="flex flex-wrap items-center gap-2 text-[12px] leading-[17px] text-muted-foreground">
                      {environment.lastProbe ? (
                        <>
                          <Badge variant={environment.lastProbe.ok ? "success" : "destructive"}>{t(environment.lastProbe.ok ? "probe.answered" : "probe.didNotAnswer")}</Badge>
                          <span>{formatDateTime(environment.lastProbe.at)}</span>
                        </>
                      ) : (
                        <span>{t("probe.never")}</span>
                      )}
                      {environment.activeLeases > 0 ? <span>{t("openLeases", { count: environment.activeLeases })}</span> : null}
                      {environment.agentCount > 0 ? <span>{t("agentsHere", { count: environment.agentCount })}</span> : null}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {selected ? <EnvironmentDetail companyId={company.id} environment={selected} capabilities={capabilities.data} /> : null}
        </div>
      )}

      {/* Mounted only while open: the form reads the vault's key list, and a closed dialog should ask nothing. */}
      {creating ? (
        <EnvironmentCreateDialog
          companyId={company.id}
          capabilities={capabilities.data}
          existingNames={items.map((environment) => environment.name)}
          open
          onOpenChange={setCreating}
          onCreated={(made) => setChosenId(made.id)}
        />
      ) : null}
    </PageContainer>
  );
}
