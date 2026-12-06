"use client";

import { Workflow } from "lucide-react";
import { useTranslations } from "next-intl";
import { Badge, Tabs, TabsContent, TabsList, TabsTrigger } from "@hindsight-os/ui";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { teamHref } from "@/components/nav-items";
import { CardSkeleton } from "@/components/page-skeleton";
import { useProgress } from "@/lib/api/business-functions";
import { usePlatform, useTeamWork } from "@/lib/team-work";
import { FunctionOperatingView } from "./function-operating-view";
import { FunctionOverview } from "./function-overview";
import { GettingStartedSteps } from "./getting-started-steps";

const tabStyle = "rounded-none border-b-2 border-transparent px-1 data-[state=active]:border-foreground data-[state=active]:bg-transparent data-[state=active]:shadow-none";

export function BusinessFunctionPage({ functionSlug }: { functionSlug: string }) {
  const company = useCompany();
  const t = useTranslations("businessFunction");
  const overview = useTranslations("functionOverview");
  const { work, functions, isPending, error, refetch } = useTeamWork(company.id);
  const fn = functions.find(candidate => candidate.slug === functionSlug) ?? null;
  const progress = useProgress(company.id, fn?.id ?? null);
  const platform = usePlatform(company.id, fn);

  if (isPending || error || !fn) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} />
        {isPending ? <CardSkeleton /> : error ? <ErrorState error={error} onRetry={refetch} /> : <EmptyState icon={Workflow} title={t("notFound")} description={t("notFoundDetail")} />}
      </PageContainer>
    );
  }

  const team = work.find(candidate => candidate.team.id === fn.teamId)?.team;
  const teamPath = team ? teamHref(company.slug, team.slug) : null;
  const status = fn.status === "paused" ? t("statusPaused") : fn.status === "setting_up" ? t("statusSettingUp") : t("statusRunning");
  return (
    <PageContainer>
      {team && teamPath ? (
        <PageHeader title={team.name} titleHref={teamPath} crumbs={team.name === fn.name ? [] : [{ label: fn.name }]} />
      ) : <PageHeader title={fn.name} />}
      <header>
        <div className="mb-2 flex items-center gap-2 text-xs text-muted-foreground">
          {status}
          {platform && <Badge variant="outline" data-testid="platform-chip">{platform}</Badge>}
        </div>
        <h2 className="text-3xl font-semibold tracking-tight">{fn.name}</h2>
        {progress.data?.northStar && <p className="mt-2 max-w-prose text-sm text-muted-foreground">{progress.data.northStar.statement}</p>}
      </header>
      <Tabs key={fn.id} defaultValue="overview">
        <TabsList aria-label={t("title")} className="w-full justify-start gap-6 rounded-none border-b bg-transparent p-0">
          <TabsTrigger className={tabStyle} value="overview">{overview("tab")}</TabsTrigger>
          <TabsTrigger className={tabStyle} value="operating">{overview("operating")}</TabsTrigger>
        </TabsList>
        <TabsContent value="overview" className="mt-5 space-y-6">
          {(fn.status === "setting_up" || fn.gettingStarted.some(step => step.status === "open")) && <GettingStartedSteps fn={fn} slug={company.slug} />}
          <FunctionOverview fn={fn} teamPath={teamPath} />
        </TabsContent>
        <TabsContent value="operating" className="mt-5"><FunctionOperatingView fn={fn} /></TabsContent>
      </Tabs>
    </PageContainer>
  );
}
