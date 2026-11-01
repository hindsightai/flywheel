"use client";

import { Bot, Plug, Send, Workflow } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Agent, BusinessFunction, Task } from "@hindsight-os/shared";
import { Badge, SectionLabel } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { usePipeline } from "@/lib/api/pipelines";
import { useMe } from "@/lib/api/me";
import { useRules } from "@/lib/api/rules";
import { useSolution } from "@/lib/api/solutions";
import { connectionStates, isPublished, isPublishedSince, platformOf, useTeamWork, workProductCounts } from "@/lib/team-work";
import { formatDay } from "@/lib/format";
import { listsAsRows, showsGallery } from "@/lib/traits";
import { useAgentLabel } from "@/components/actor-chip";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { PublishSlots } from "@/components/business-functions/publish-slots";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { teamHref } from "@/components/nav-items";
import { CardSkeleton } from "@/components/page-skeleton";
import { DeliverableCard } from "@/components/teams/deliverable-card";
import { useDeliverableMedia } from "@/components/teams/deliverable-media";
import { CommitmentLine } from "@/components/teams/function-card";
import { KpiTiles } from "@/components/teams/kpi-tiles";
import { serverHolds } from "@/components/teams/team-rules";
import { WorkTable } from "@/components/teams/work-table";

const DELIVERABLES_ON_THE_PAGE = 4;

/**
 * One business function, as UX spec section 5.3 orders it.
 *
 * The platform chip, the name and who approves its work. Then its own numbers, its agents, the strategy it
 * follows, its stages, its promise, and two columns: what it published on the left, who approves what and
 * what it is connected to on the right.
 *
 * The deliverables block is absent, not empty, for a function whose traits say there is nothing to look at.
 * Zero is a real answer: a function like that is judged by its numbers alone.
 */
export function BusinessFunctionPage({ functionSlug }: { functionSlug: string }) {
  const company = useCompany();
  const t = useTranslations("businessFunction");
  const { work, types, functions, tasks, isPending, error, refetch } = useTeamWork(company.id);
  const me = useMe();
  const media = useDeliverableMedia(company.id);
  const fn = functions.find((candidate: BusinessFunction) => candidate.slug === functionSlug) ?? null;
  const solution = useSolution(fn?.solutionKey ?? null);
  const pipeline = usePipeline(company.id, fn?.pipelineId ?? "");
  const agents = useAgents(company.id);
  // The header names the team once, so an agent here is its name alone.
  const agentLabel = useAgentLabel(company.id);
  // The function's rules and the rules for every team. The team page holds the whole block; this is the short list.
  const rules = useRules(company.id, fn?.id ?? null, fn !== null);
  const tr = useTranslations("rules");

  if (isPending) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} />
        <CardSkeleton />
      </PageContainer>
    );
  }
  if (error) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} />
        <ErrorState error={error} onRetry={refetch} />
      </PageContainer>
    );
  }
  if (!fn) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} />
        <EmptyState icon={Workflow} title={t("notFound")} description={t("notFoundDetail")} />
      </PageContainer>
    );
  }

  const team = work.find((candidate) => candidate.team.id === fn.teamId);
  const items = tasks.filter((item: Task) => item.businessFunctionId === fn.id);
  const published = items.filter((item: Task) => isPublished(item, types));
  // The last stage holds nothing open: what reaches it is finished. So it counts what the week published.
  const publishedThisWeek = published.filter((item: Task) => isPublishedSince(item, types, Date.now())).length;
  const products = workProductCounts(items, types, t("otherWork"));
  const approver = me.data?.user?.displayName ?? t("you");
  const platform = platformOf(solution.data, fn.id, tasks);
  const connections = connectionStates(solution.data, fn.id, tasks);
  const teamAgents = (agents.data ?? []).filter((agent: Agent) => team?.team.agentIds.includes(agent.id));
  // The board belongs to the team, so a function with no team to read has no board to open.
  const teamPath = team ? teamHref(company.slug, team.team.slug) : `/c/${company.slug}`;
  const boardHref = team ? teamHref(company.slug, team.team.slug, "board") : null;

  return (
    <PageContainer>
      {/* The team, then the function. A team named after its one function is named once. */}
      {team ? (
        <PageHeader title={team.team.name} titleHref={teamHref(company.slug, team.team.slug)} crumbs={team.team.name === fn.name ? [] : [{ label: fn.name }]} />
      ) : (
        <PageHeader title={fn.name} />
      )}

      <header>
        {platform ? (
          <Badge variant="outline" data-testid="platform-chip">
            {platform}
          </Badge>
        ) : null}
        <h2 className="mt-2 text-[20px] font-semibold text-foreground">{fn.name}</h2>
        <p className="mt-1 text-[13px] text-muted-foreground">{t("headerLine", { team: team?.team.name ?? "", approver })}</p>
      </header>

      <KpiTiles functionId={fn.id} published={published.length} />

      <section className="flex flex-col gap-3">
        <SectionLabel count={teamAgents.length}>{t("agents")}</SectionLabel>
        {teamAgents.length === 0 ? (
          <EmptyState icon={Bot} title={t("noAgents")} description={t("noAgentsDetail")} />
        ) : (
          <div className="flex flex-wrap gap-2">
            {teamAgents.map((agent: Agent) => (
              <Link key={agent.id} href={`/c/${company.slug}/agents/${agent.id}`} className="rounded-lg border border-border bg-card px-3 py-2 hover:border-foreground/30">
                <div className="text-[13px] font-medium text-foreground">{agentLabel(agent)}</div>
                <div className="text-[11px] text-muted-foreground">{agent.title}</div>
              </Link>
            ))}
          </div>
        )}
      </section>

      {solution.data ? (
        <section className="flex flex-col gap-3">
          <SectionLabel>{t("strategy")}</SectionLabel>
          <div className="rounded-lg border border-border bg-card p-4">
            <p className="text-[13px] leading-6 text-foreground">{solution.data.identity.oneLine}</p>
            <ul className="mt-3 flex flex-col gap-1 border-t border-border pt-3">
              {solution.data.documents.map((doc) => (
                <li key={doc.key} className="flex items-center justify-between gap-3 text-[12px]">
                  <span className="min-w-0 truncate text-foreground">{doc.title}</span>
                  <span className="shrink-0 text-muted-foreground">{doc.writtenByThePerson ? t("writtenWithYou") : t("writtenByTheTeam")}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>
      ) : null}

      <section className="flex flex-col gap-3">
        <SectionLabel
          action={
            <span className="flex gap-3">
              {fn.pipelineId ? (
                <Link href={`/c/${company.slug}/pipelines/${fn.pipelineId}/settings`} className="text-primary hover:underline">
                  {t("editStages")}
                </Link>
              ) : null}
              {boardHref ? (
                <Link href={boardHref} className="text-primary hover:underline">
                  {t("openTheBoard")}
                </Link>
              ) : null}
            </span>
          }
        >
          {t("pipeline")}
        </SectionLabel>
        {pipeline.data && pipeline.data.stages.length > 0 ? (
          // One column per stage. A fixed grid of five left grey boxes beside a strip of four.
          <div className="flex flex-wrap gap-px overflow-hidden rounded-lg border border-border bg-border" data-testid="pipeline-stages">
            {pipeline.data.stages.map((stage) => (
              <div key={stage.id} className="min-w-32 flex-1 bg-card p-3" data-testid="pipeline-stage">
                <div className="truncate text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{stage.name}</div>
                <div className="mt-1 text-[22px] font-semibold leading-[22px] tabular-nums text-foreground">{stage.isTerminal ? publishedThisWeek : stage.openCount}</div>
                <div className="mt-1 truncate text-[11px] text-muted-foreground">{stage.isTerminal ? t("stagePublishedThisWeek") : (stage.ownerAgentName ?? t("nobodyOwns"))}</div>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState icon={Workflow} title={t("noStages")} description={t("noStagesDetail")} />
        )}
      </section>

      <section className="flex flex-col gap-3">
        <SectionLabel>{t("commitment")}</SectionLabel>
        <p className="rounded-lg border border-border bg-card p-4 text-[13px] text-foreground">
          <CommitmentLine fn={fn} />
        </p>
      </section>

      {/* Only a clock slot promise has slots to show. Its numbers above judge a rate or a response window. */}
      {fn.commitment?.kind === "clock_slot" ? <PublishSlots companyId={company.id} functionId={fn.id} commitment={fn.commitment} /> : null}

      <div className="grid gap-4 xl:grid-cols-2">
        <div className="flex flex-col gap-4">
          {/* Absent, not empty: a function that reviews no output was never going to fill a gallery. */}
          {showsGallery(fn) ? (
            <section className="flex flex-col gap-3">
              <SectionLabel
                count={published.length}
                action={
                  team ? (
                    <Link href={teamHref(company.slug, team.team.slug, "published")} className="text-primary hover:underline">
                      {t("seeAll")}
                    </Link>
                  ) : null
                }
              >
                {t("publishedWork")}
              </SectionLabel>
              {published.length === 0 ? (
                <EmptyState icon={Send} title={t("nothingPublished")} description={t("nothingPublishedDetail")} />
              ) : /* Hundreds, all alike, are one row each. */
              listsAsRows(fn) ? (
                <WorkTable
                  atLabel={t("publishedColumn")}
                  rows={published.slice(0, DELIVERABLES_ON_THE_PAGE).map((item: Task) => ({
                    item,
                    href: `/c/${company.slug}/tasks/${item.identifier}`,
                    functionName: fn.name,
                    state: (item.deliverableTypeId ? types.get(item.deliverableTypeId)?.label : null) ?? t("otherWork"),
                    waitingOn: null,
                    at: item.completedAt ?? item.updatedAt,
                  }))}
                />
              ) : (
                <div className="grid gap-3 sm:grid-cols-4">
                  {published.slice(0, DELIVERABLES_ON_THE_PAGE).map((item: Task) => (
                    <DeliverableCard key={item.id} slug={company.slug} item={item} fn={fn} artifact={media.of(item)} />
                  ))}
                </div>
              )}
            </section>
          ) : null}

          {/* Work products are a count behind one link to the board. They never appear beside a deliverable. */}
          <section className="flex flex-col gap-3">
            <SectionLabel>{t("workProducts")}</SectionLabel>
            <div className="rounded-lg border border-border bg-card p-4" data-testid="work-products">
              <p className="text-[12px] text-muted-foreground">{t("workProductsNote")}</p>
              <ul className="mt-3 flex flex-col gap-1">
                {products.length === 0 ? <li className="text-[13px] text-muted-foreground">{t("noWorkProducts")}</li> : null}
                {products.slice(0, 5).map((row) => (
                  <li key={row.label} className="flex items-center justify-between gap-3 text-[13px]">
                    <span className="min-w-0 truncate text-foreground">{row.label}</span>
                    <span className="shrink-0 tabular-nums text-foreground">{row.count}</span>
                  </li>
                ))}
              </ul>
              <Link href={boardHref ?? teamPath} className="mt-3 inline-block text-[12px] text-primary hover:underline">
                {t("openTheBoard")}
              </Link>
            </div>
          </section>
        </div>

        <div className="flex flex-col gap-4">
          <section className="flex flex-col gap-3">
            <SectionLabel>{t("whoApproves")}</SectionLabel>
            <div className="rounded-lg border border-border bg-card p-4" data-testid="who-approves">
              <p className="text-[13px] text-foreground">{t("approverLine", { approver })}</p>
              <div className="mt-3 border-t border-border pt-3" data-testid="rules-here">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[12px] font-medium text-foreground">{t("rulesHere")}</span>
                  {team ? (
                    <Link href={`${teamHref(company.slug, team.team.slug, "settings")}#rules`} className="text-[12px] text-primary hover:underline">
                      {t("seeRules")}
                    </Link>
                  ) : null}
                </div>
                <ul className="mt-2 flex flex-col gap-1.5">
                  {rules.data && rules.data.items.length === 0 ? <li className="text-[12px] text-muted-foreground">{t("noRulesHere")}</li> : null}
                  {(rules.data?.items ?? []).map((rule) => (
                    <li key={rule.id} className="flex items-start justify-between gap-3 text-[12px]">
                      <span className="min-w-0 text-foreground">{rule.text}</span>
                      <Badge variant={rule.status === "proposed" ? "warning" : serverHolds(rule) ? "default" : "neutral"} className="shrink-0">
                        {rule.status === "proposed" ? tr("proposed") : serverHolds(rule) ? tr("serverHolds") : tr("agentsCheck")}
                      </Badge>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </section>

          <section className="flex flex-col gap-3">
            <SectionLabel>{t("connections")}</SectionLabel>
            <div className="rounded-lg border border-border bg-card p-4">
              {connections.length === 0 ? (
                <p className="text-[13px] text-muted-foreground">{t("noConnections")}</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {connections.map(({ slot, skippedAt }) => (
                    <li key={slot.key} className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="truncate text-[13px] text-foreground">{skippedAt ? t("connectionSkipped", { label: slot.label, date: formatDay(skippedAt) }) : slot.label}</div>
                        <div className="truncate text-[12px] text-muted-foreground">{slot.purpose}</div>
                      </div>
                      <Link href={`/c/${company.slug}/connectors`} className="shrink-0 text-[12px] text-primary hover:underline">
                        <Plug className="mr-1 inline size-3" aria-hidden />
                        {t("openConnectors")}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        </div>
      </div>
    </PageContainer>
  );
}
