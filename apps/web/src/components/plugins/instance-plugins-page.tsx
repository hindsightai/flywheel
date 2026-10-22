"use client";

import { useState } from "react";
import { Puzzle } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Plugin } from "@hindsight-os/shared";
import { Badge, Button, Card, CardContent, Input } from "@hindsight-os/ui";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { isApiError } from "@/lib/api/client";
import { useInstallPlugin, useInstancePlugins, usePluginAction, usePluginExamples, useUninstallPlugin } from "@/lib/api/plugins";
import { PluginStatusBadge } from "./plugin-status-badge";

/**
 * The instance's plugin manager: what is installed, what it may do, and the five verbs.
 *
 * The capabilities are printed on every card because they are what the operator agrees to: every host
 * service the worker can reach is gated on one, and the list is read before the plugin is turned on.
 */
export function InstancePluginsPage() {
  const t = useTranslations("plugins");
  const list = useInstancePlugins();
  if (list.error) {
    return (
      <PageContainer className="max-w-[880px] xl:max-w-[880px] 2xl:max-w-[880px]">
        <PageHeader title={t("title")} description={t("subtitle")} />
        {isApiError(list.error, "missing_capability") || isApiError(list.error, "forbidden") ? <EmptyState icon={Puzzle} title={t("adminOnly")} description={t("adminOnlyHint")} /> : <ErrorState error={list.error} onRetry={() => void list.refetch()} />}
      </PageContainer>
    );
  }
  return (
    <PageContainer className="max-w-[880px] xl:max-w-[880px] 2xl:max-w-[880px]">
      <PageHeader title={t("title")} description={t("subtitle")} />
      <InstallPanel />
      {list.isPending ? <CardSkeleton /> : list.data.items.length === 0 ? <EmptyState icon={Puzzle} title={t("empty")} description={t("emptyHint")} /> : list.data.items.map((plugin) => <PluginCard key={plugin.id} plugin={plugin} />)}
    </PageContainer>
  );
}

function InstallPanel() {
  const t = useTranslations("plugins");
  const examples = usePluginExamples();
  const install = useInstallPlugin();
  const [path, setPath] = useState("");
  const done = (plugin: Plugin) => {
    setPath("");
    toast.success(plugin.status === "error" ? t("installedWithError", { name: plugin.displayName }) : t("installed", { name: plugin.displayName }));
  };
  return (
    <Card>
      <CardContent className="flex flex-col gap-3 p-4">
        <h2 className="text-sm font-semibold">{t("install")}</h2>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (path.trim()) install.mutate({ path: path.trim() }, { onSuccess: done });
          }}
        >
          <label className="flex min-w-[260px] flex-1 flex-col gap-1 text-[13px]">
            <span className="text-muted-foreground">{t("pathLabel")}</span>
            <Input value={path} onChange={(event) => setPath(event.target.value)} placeholder="/path/to/plugin" aria-label={t("pathLabel")} />
          </label>
          <Button type="submit" size="sm" disabled={install.isPending || !path.trim()}>
            {t("installFromPath")}
          </Button>
        </form>
        <p className="text-[12px] text-muted-foreground">{t("pathHint")}</p>
        {examples.data && examples.data.items.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2" data-testid="plugin-examples">
            <span className="text-[12px] text-muted-foreground">{t("examples")}</span>
            {examples.data.items.map((example) => (
              <Button key={example.key} variant="outline" size="sm" disabled={install.isPending} title={example.description} onClick={() => install.mutate({ example: example.key }, { onSuccess: done })}>
                {example.displayName}
              </Button>
            ))}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function PluginCard({ plugin }: { plugin: Plugin }) {
  const t = useTranslations("plugins");
  const act = usePluginAction();
  const uninstall = useUninstallPlugin();
  const [confirming, setConfirming] = useState(false);
  const run = (action: "enable" | "disable" | "restart" | "upgrade") => act.mutate({ pluginId: plugin.id, action }, { onSuccess: (updated) => toast.success(t(`acted.${action}`, { name: updated.displayName })) });
  return (
    <Card data-testid={`plugin-${plugin.pluginKey}`}>
      <CardContent className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold">{plugin.displayName}</h3>
          <span className="text-[12px] text-muted-foreground">
            {plugin.pluginKey} · {plugin.version}
          </span>
          <PluginStatusBadge plugin={plugin} />
          <div className="flex-1" />
          {plugin.status === "enabled" ? (
            <Button variant="outline" size="sm" disabled={act.isPending} onClick={() => run("disable")}>
              {t("disable")}
            </Button>
          ) : (
            <Button size="sm" disabled={act.isPending} onClick={() => run("enable")}>
              {t("enable")}
            </Button>
          )}
          <Button variant="outline" size="sm" disabled={act.isPending} onClick={() => run("restart")}>
            {t("restart")}
          </Button>
          <Button variant="outline" size="sm" disabled={act.isPending} onClick={() => run("upgrade")}>
            {t("reload")}
          </Button>
          {confirming ? (
            <>
              <Button variant="destructive" size="sm" disabled={uninstall.isPending} onClick={() => uninstall.mutate(plugin.id, { onSuccess: () => toast.success(t("uninstalled", { name: plugin.displayName })) })}>
                {t("uninstallConfirm")}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setConfirming(false)}>
                {t("keep")}
              </Button>
            </>
          ) : (
            <Button variant="ghost" size="sm" onClick={() => setConfirming(true)}>
              {t("uninstall")}
            </Button>
          )}
        </div>
        <p className="text-[13px] text-muted-foreground">{plugin.description}</p>
        {plugin.lastError ? (
          <p className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-[13px]" data-testid="plugin-error">
            {plugin.lastError}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-1" data-testid="plugin-capabilities">
          <span className="text-[12px] text-muted-foreground">{t("mayDo")}</span>
          {plugin.capabilities.length === 0 ? <span className="text-[12px] text-muted-foreground">{t("nothingDeclared")}</span> : plugin.capabilities.map((capability) => <Badge key={capability} variant="outline">{capability}</Badge>)}
        </div>
        <div className="flex flex-wrap gap-3 text-[12px] text-muted-foreground">
          <span>{t("jobsCount", { count: plugin.jobs.length })}</span>
          <span>{t("webhooksCount", { count: plugin.webhooks.length })}</span>
          <span>{t("toolsCount", { count: plugin.tools.length })}</span>
          <span>{t("pagesCount", { count: plugin.ui.length })}</span>
          <span data-testid="plugin-companies">{t("onFor", { count: plugin.enabledCompanyIds.length })}</span>
        </div>
      </CardContent>
    </Card>
  );
}
