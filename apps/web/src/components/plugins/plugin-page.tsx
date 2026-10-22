"use client";

import { Puzzle } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { apiOrigin } from "@/lib/api/client";
import { useCompanyPlugin } from "@/lib/api/plugins";

/**
 * A plugin's page, in a frame.
 *
 * The frame's source is the plugin's own directory on the API origin, under a policy of `default-src 'self'`,
 * so the page can reach its own files and the bridge and nothing else — not this app's DOM, not another
 * origin. The company and plugin it is for travel in the query string, which is how the page builds its
 * bridge addresses; nothing else is handed across.
 */
export function PluginPage({ pluginKey, pageKey }: { pluginKey: string; pageKey: string | null }) {
  const company = useCompany();
  const t = useTranslations("plugins.page");
  const plugin = useCompanyPlugin(company.id, pluginKey);
  if (plugin.isPending) {
    return (
      <PageContainer>
        <CardSkeleton />
      </PageContainer>
    );
  }
  if (plugin.error) {
    return (
      <PageContainer>
        <ErrorState error={plugin.error} onRetry={() => void plugin.refetch()} />
      </PageContainer>
    );
  }
  const pages = plugin.data.ui.filter((page) => page.kind === "page");
  const page = pages.find((candidate) => candidate.key === (pageKey ?? pages[0]?.key));
  if (!plugin.data.enabledForCompany || !page) {
    return (
      <PageContainer>
        <EmptyState icon={Puzzle} title={t("notFound")} description={t("notFoundHint")} action={<Button asChild><Link href={`/c/${company.slug}/settings/plugins`}>{t("settings")}</Link></Button>} />
      </PageContainer>
    );
  }
  const src = `${apiOrigin()}${page.url}?companyId=${encodeURIComponent(company.id)}&plugin=${encodeURIComponent(plugin.data.pluginKey)}`;
  return (
    <PageContainer className="max-w-none xl:max-w-none 2xl:max-w-none">
      <PageHeader
        title={page.displayName}
        description={plugin.data.displayName}
        actions={
          <Button variant="outline" size="sm" asChild>
            <Link href={`/c/${company.slug}/plugins/${plugin.data.pluginKey}`}>{t("dashboard")}</Link>
          </Button>
        }
      />
      <iframe title={`${plugin.data.displayName} · ${page.displayName}`} src={src} data-testid="plugin-frame" sandbox="allow-scripts allow-same-origin allow-forms" className="min-h-[70vh] w-full flex-1 rounded-lg border border-border bg-card" />
    </PageContainer>
  );
}
