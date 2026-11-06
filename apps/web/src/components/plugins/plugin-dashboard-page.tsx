"use client";

import { Puzzle } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { PluginDashboard } from "@hindsight-os/shared";
import { Badge, Button, Card, CardContent } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { useCompanyPluginDashboard, useCompanyPluginManagedResources, useRunCompanyPluginJob } from "@/lib/api/plugins";
import { apiOrigin } from "@/lib/api/client";
import { PluginStatusBadge } from "./plugin-status-badge";

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : "—");

/**
 * One plugin as this company sees it: whether it is well, its jobs with a Run now, its webhook addresses,
 * what it did lately and what each hook said. Everything an operator asks when a plugin seems odd, on one page.
 */
export function PluginDashboardPage({ pluginKey }: { pluginKey: string }) {
  const company = useCompany();
  const t = useTranslations("plugins.dashboard");
  const dashboard = useCompanyPluginDashboard(company.id, pluginKey);
  if (dashboard.isPending) {
    return (
      <PageContainer>
        <CardSkeleton />
      </PageContainer>
    );
  }
  if (dashboard.error) {
    return (
      <PageContainer>
        <ErrorState error={dashboard.error} onRetry={() => void dashboard.refetch()} />
      </PageContainer>
    );
  }
  const { plugin, health } = dashboard.data;
  return (
    <PageContainer>
      <PageHeader
        title={plugin.displayName}
        description={plugin.description}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <PluginStatusBadge plugin={plugin} />
            {plugin.ui
              .filter((page) => page.kind === "page")
              .map((page) => (
                <Button key={page.key} variant="outline" size="sm" asChild>
                  <Link href={`/c/${company.slug}/p/${plugin.pluginKey}/${page.key}`}>{page.displayName}</Link>
                </Button>
              ))}
            <Button variant="outline" size="sm" asChild>
              <Link href={`/c/${company.slug}/settings/plugins`}>{t("settings")}</Link>
            </Button>
          </div>
        }
      />
      <Card data-testid="plugin-health">
        <CardContent className="flex flex-wrap items-center gap-3 p-4 text-[13px]">
          <Badge variant={health.status === "ok" ? "default" : health.status === "stopped" ? "outline" : "destructive"}>{t(`health.${health.status}`)}</Badge>
          <span>{health.message ?? (health.workerRunning ? t("workerUp") : t("workerDown"))}</span>
          <span className="text-muted-foreground">{t("checkedAt", { when: when(health.checkedAt) })}</span>
        </CardContent>
      </Card>
      <Jobs dashboard={dashboard.data} />
      {plugin.webhooks.length > 0 ? (
        <Card>
          <CardContent className="flex flex-col gap-2 p-4">
            <h2 className="text-sm font-semibold">{t("webhooks")}</h2>
            <p className="text-[12px] text-muted-foreground">{t("webhooksHint")}</p>
            {plugin.webhooks.map((hook) => (
              <div key={hook.key} className="flex flex-wrap items-center gap-2 text-[13px]" data-testid={`webhook-${hook.key}`}>
                <span className="font-medium">{hook.displayName}</span>
                <code className="rounded bg-muted px-1.5 py-0.5 text-[12px]">{`${apiOrigin()}${hook.url}?companyId=${company.id}`}</code>
              </div>
            ))}
            {dashboard.data.recentDeliveries.length > 0 ? (
              <ul className="flex flex-col gap-1 text-[12px]" data-testid="deliveries">
                {dashboard.data.recentDeliveries.map((delivery) => (
                  <li key={delivery.id} className="flex flex-wrap items-center gap-2">
                    <span className="text-muted-foreground">{when(delivery.createdAt)}</span>
                    <span>{delivery.endpointKey}</span>
                    <Badge variant={delivery.status === "handled" ? "default" : "destructive"}>{t(`delivery.${delivery.status}`)}</Badge>
                    {delivery.responseStatus !== null ? <span className="text-muted-foreground">{delivery.responseStatus}</span> : null}
                    {delivery.error ? <span className="text-destructive">{delivery.error}</span> : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </CardContent>
        </Card>
      ) : null}
      {plugin.tools.length > 0 ? (
        <Card>
          <CardContent className="flex flex-col gap-2 p-4">
            <h2 className="text-sm font-semibold">{t("tools")}</h2>
            <p className="text-[12px] text-muted-foreground">{t("toolsHint")}</p>
            {plugin.tools.map((tool) => (
              <div key={tool.key} className="flex flex-wrap items-center gap-2 text-[13px]">
                <span className="font-medium">{tool.displayName}</span>
                <Badge variant="outline">{tool.riskLevel}</Badge>
                <span className="text-muted-foreground">{tool.description}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}
      <Card>
        <CardContent className="flex flex-col gap-2 p-4">
          <h2 className="text-sm font-semibold">{t("log")}</h2>
          {dashboard.data.recentLogs.length === 0 ? (
            <p className="text-[13px] text-muted-foreground">{t("logEmpty")}</p>
          ) : (
            <ul className="flex flex-col gap-1 font-mono text-[12px]" data-testid="plugin-log">
              {dashboard.data.recentLogs.map((line) => (
                <li key={line.id} className="flex gap-2">
                  <span className="text-muted-foreground">{when(line.createdAt)}</span>
                  <span className={line.level === "error" ? "text-destructive" : line.level === "warn" ? "text-warning-text" : ""}>{line.level}</span>
                  <span className="min-w-0 flex-1 break-words">{line.message}</span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardContent className="flex flex-col gap-2 p-4">
          <h2 className="text-sm font-semibold">{t("acks")}</h2>
          {dashboard.data.acknowledgments.length === 0 ? (
            <p className="text-[13px] text-muted-foreground">{t("acksEmpty")}</p>
          ) : (
            <ul className="flex flex-col gap-1 text-[12px]" data-testid="plugin-acks">
              {dashboard.data.acknowledgments.map((ack) => (
                <li key={ack.id} className="flex flex-wrap items-center gap-2">
                  <span className="text-muted-foreground">{when(ack.createdAt)}</span>
                  <span>{ack.event}</span>
                  <Badge variant={ack.ok ? "outline" : "destructive"}>{ack.ok ? t("ackOk", { ms: ack.durationMs }) : (ack.error ?? t("ackFailed"))}</Badge>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      <Managed pluginKey={pluginKey} />
    </PageContainer>
  );
}

function Jobs({ dashboard }: { dashboard: PluginDashboard }) {
  const company = useCompany();
  const t = useTranslations("plugins.dashboard");
  const run = useRunCompanyPluginJob(company.id);
  const { plugin } = dashboard;
  if (plugin.jobs.length === 0) return null;
  return (
    <Card>
      <CardContent className="flex flex-col gap-2 p-4">
        <h2 className="text-sm font-semibold">{t("jobs")}</h2>
        {plugin.jobs.map((job) => (
          <div key={job.key} className="flex flex-wrap items-center gap-2 text-[13px]" data-testid={`job-${job.key}`}>
            <span className="font-medium">{job.displayName}</span>
            <span className="text-muted-foreground">{job.describes ?? t("onRequest")}</span>
            {job.nextDueAt ? <span className="text-muted-foreground">{t("nextDue", { when: when(job.nextDueAt) })}</span> : null}
            <div className="flex-1" />
            {job.scope === "company" ? (
              <Button size="sm" variant="outline" disabled={run.isPending} onClick={() => run.mutate({ pluginKey: plugin.pluginKey, jobKey: job.key }, { onSuccess: (made) => (made.status === "succeeded" ? toast.success(t("ran", { name: job.displayName })) : toast.error(made.error ?? t("runFailed", { name: job.displayName }))) })}>
                {t("runNow")}
              </Button>
            ) : (
              <span className="text-[12px] text-muted-foreground">{t("instanceJob")}</span>
            )}
          </div>
        ))}
        {dashboard.recentRuns.length > 0 ? (
          <ul className="flex flex-col gap-1 text-[12px]" data-testid="plugin-runs">
            {dashboard.recentRuns.map((made) => (
              <li key={made.id} className="flex flex-wrap items-center gap-2">
                <span className="text-muted-foreground">{when(made.createdAt)}</span>
                <span>{made.jobKey}</span>
                <Badge variant={made.status === "succeeded" ? "outline" : made.status === "running" ? "default" : "destructive"}>{t(`run.${made.status}`)}</Badge>
                <span className="text-muted-foreground">{made.triggeredBy}</span>
                {made.error ? <span className="text-destructive">{made.error}</span> : null}
              </li>
            ))}
          </ul>
        ) : null}
      </CardContent>
    </Card>
  );
}

function Managed({ pluginKey }: { pluginKey: string }) {
  const company = useCompany();
  const t = useTranslations("plugins.dashboard");
  const managed = useCompanyPluginManagedResources(company.id, pluginKey);
  if (!managed.data || managed.data.items.length === 0) return null;
  return (
    <Card>
      <CardContent className="flex flex-col gap-2 p-4">
        <h2 className="text-sm font-semibold">{t("managed")}</h2>
        <p className="text-[12px] text-muted-foreground">{t("managedHint")}</p>
        <ul className="flex flex-col gap-1 text-[13px]" data-testid="plugin-managed">
          {managed.data.items.map((resource) => (
            <li key={resource.id} className="flex items-center gap-2">
              <Badge variant="outline">{resource.kind}</Badge>
              <span>{resource.resourceKey}</span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

/** For a plugin that is not on here: say so, and where to turn it on. */
export function PluginNotOn() {
  const company = useCompany();
  const t = useTranslations("plugins.dashboard");
  return (
    <PageContainer>
      <EmptyState icon={Puzzle} title={t("notOn")} description={t("notOnHint")} action={<Button asChild><Link href={`/c/${company.slug}/settings/plugins`}>{t("settings")}</Link></Button>} />
    </PageContainer>
  );
}
