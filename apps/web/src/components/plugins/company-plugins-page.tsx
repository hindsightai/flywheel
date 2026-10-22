"use client";

import { Puzzle } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Plugin } from "@hindsight-os/shared";
import { Button, Card, CardContent, Switch } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { useCompanyPluginConfig, useCompanyPluginToggle, useInstancePlugins, useTestCompanyPluginConfig, useWriteCompanyPluginConfig } from "@/lib/api/plugins";
import { PluginConfigForm } from "./plugin-config-form";
import { PluginStatusBadge } from "./plugin-status-badge";

/**
 * The company's side of plugins: every plugin the instance has on, with a switch for this company and the
 * config this company sets. Installing is the instance's business and is linked, not duplicated.
 */
export function CompanyPluginsPage() {
  const company = useCompany();
  const t = useTranslations("plugins.company");
  const list = useInstancePlugins(company.id);
  const toggle = useCompanyPluginToggle(company.id);
  const available = (list.data?.items ?? []).filter((plugin) => plugin.status === "enabled" || plugin.enabledForCompany);
  return (
    <PageContainer className="max-w-[880px] xl:max-w-[880px] 2xl:max-w-[880px]">
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        actions={
          <Button variant="outline" size="sm" asChild>
            <Link href="/instance/plugins">{t("manage")}</Link>
          </Button>
        }
      />
      {list.isPending ? (
        <CardSkeleton />
      ) : list.error ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : available.length === 0 ? (
        <EmptyState icon={Puzzle} title={t("empty")} description={t("emptyHint")} />
      ) : (
        available.map((plugin) => (
          <Card key={plugin.id} data-testid={`plugin-${plugin.pluginKey}`}>
            <CardContent className="flex flex-col gap-3 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold">{plugin.displayName}</h3>
                <PluginStatusBadge plugin={plugin} />
                <div className="flex-1" />
                {plugin.enabledForCompany ? (
                  <Button variant="outline" size="sm" asChild>
                    <Link href={`/c/${company.slug}/plugins/${plugin.pluginKey}`}>{t("open")}</Link>
                  </Button>
                ) : null}
                <Switch
                  checked={Boolean(plugin.enabledForCompany)}
                  aria-label={plugin.enabledForCompany ? t("turnOff", { name: plugin.displayName }) : t("turnOn", { name: plugin.displayName })}
                  disabled={toggle.isPending || plugin.status !== "enabled"}
                  onCheckedChange={(on) => toggle.mutate({ pluginKey: plugin.pluginKey, on }, { onSuccess: () => toast.success(on ? t("turnedOn", { name: plugin.displayName }) : t("turnedOff", { name: plugin.displayName })) })}
                />
              </div>
              <p className="text-[13px] text-muted-foreground">{plugin.description}</p>
              {plugin.enabledForCompany ? <CompanyConfig plugin={plugin} /> : null}
            </CardContent>
          </Card>
        ))
      )}
    </PageContainer>
  );
}

function CompanyConfig({ plugin }: { plugin: Plugin }) {
  const company = useCompany();
  const t = useTranslations("plugins.company");
  const config = useCompanyPluginConfig(company.id, plugin.pluginKey);
  const write = useWriteCompanyPluginConfig(company.id);
  const test = useTestCompanyPluginConfig(company.id);
  const fields = plugin.config.filter((field) => field.perCompany);
  if (fields.length === 0) return null;
  if (config.isPending) return <CardSkeleton />;
  if (config.error) return <ErrorState error={config.error} onRetry={() => void config.refetch()} />;
  return (
    <div className="flex flex-col gap-2 border-t border-border pt-3">
      <h4 className="text-[13px] font-semibold">{t("configHeading")}</h4>
      <PluginConfigForm fields={fields} current={config.data} saving={write.isPending} onSave={(values) => write.mutateAsync({ pluginKey: plugin.pluginKey, values })} onTest={() => test.mutateAsync(plugin.pluginKey)} testing={test.isPending} />
    </div>
  );
}
