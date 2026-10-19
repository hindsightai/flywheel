"use client";

import { Activity, Bot } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button, StatTile } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { PlaceholderTile } from "@/components/overview/placeholder-tile";

/** Spec §8 overview, wired to what exists: agents by status live, tasks and awaiting-you placeholders until phase 5. */
export function OverviewPage() {
  const company = useCompany();
  const t = useTranslations("overview");
  const tn = useTranslations("nav");
  const agents = useAgents(company.id);
  const active = agents.data?.filter((agent) => agent.status === "active").length ?? 0;

  return (
    <PageContainer>
      <PageHeader title={t("title")} description={t("subtitle")} />
      <div className="grid gap-4 md:grid-cols-3">
        {agents.isPending ? (
          <CardSkeleton className="h-[86px]" />
        ) : agents.error ? (
          <div className="md:col-span-3">
            <ErrorState error={agents.error} onRetry={() => void agents.refetch()} />
          </div>
        ) : (
          <StatTile label={t("activeAgents")} value={active} icon={<Bot />} />
        )}
        <PlaceholderTile label={t("openTasks")} hint={t("comingNext")} />
        <PlaceholderTile label={t("awaitingYou")} hint={t("comingNext")} />
      </div>
      <section className="flex flex-col gap-3">
        <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("activity")}</h2>
        <EmptyState
          icon={Activity}
          title={t("noActivity")}
          description={t("noActivityHint")}
          action={
            <Button variant="outline" asChild>
              <Link href={`/c/${company.slug}/agents`}>{tn("agents")}</Link>
            </Button>
          }
        />
      </section>
    </PageContainer>
  );
}
