"use client";

import { Check, Plug, Send, ShieldCheck, Workflow } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Agent, BusinessFunction, Task, WorkProductListItem } from "@hindsight-os/shared";
import { Badge, cn, SectionLabel } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { usePipeline } from "@/lib/api/pipelines";
import { useMe } from "@/lib/api/me";
import { useRules } from "@/lib/api/rules";
import { useSolution } from "@/lib/api/solutions";
import { useWorkProducts } from "@/lib/api/work-products";
import { connectionStates, isPublishedWork, platformOf, useTeamWork } from "@/lib/team-work";
import { formatDay } from "@/lib/format";
import { listsAsRows, showsGallery } from "@/lib/traits";
import { useAgentLabel } from "@/components/actor-chip";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { DeleteSection } from "@/components/removal/delete-section";
import { PlanHero } from "@/components/business-functions/plan";
import { PublishSlots } from "@/components/business-functions/publish-slots";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { WaysToDoBetter } from "@/components/improvements/ways-to-do-better";
import { teamHref } from "@/components/nav-items";
import { CardSkeleton } from "@/components/page-skeleton";
import { CommitmentLine, deliverableLabels, promises } from "@/components/teams/function-card";
import { KpiTiles } from "@/components/teams/kpi-tiles";
import { TeamLearned } from "@/components/teams/team-learned";
import { serverHolds } from "@/components/teams/team-rules";
import { WorkTable } from "@/components/teams/work-table";
import { isOpenWork, stripBoxes } from "@/components/teams/work-board";
import { workProductPath } from "@/components/work-products/part-of-chip";
import { SentOutCard } from "@/components/work-products/sent-out-card";

const DELIVERABLES_ON_THE_PAGE = 3;
const RULES_ON_THE_PAGE = 5;

/**
 * One business function, as the guide of 2026-11-02 orders it.
 *
 * The status, the name, the agents and who approves its work. Then the plan, the agent team, its own numbers and
 * its stages. Two columns follow: what the team learned on the left; the approver, the rules, the connections and
 * the work products on the right. The published work runs the full width at the end.
 *
 * The deliverables block is absent, not empty, for a function whose traits say there is nothing to look at.
 * Zero is a real answer: a function like that is judged by its numbers alone.
 */
export function BusinessFunctionPage({ functionSlug }: { functionSlug: string }) {
  const company = useCompany();
  const t = useTranslations("businessFunction");
  const { work, functions, tasks, isPending, error, refetch } = useTeamWork(company.id);
  const me = useMe();
  const fn = functions.find((candidate: BusinessFunction) => candidate.slug === functionSlug) ?? null;
  // The function's work products: the stage counts, what went out, and the work products it tracks.
  const fnWork = useWorkProducts(company.id, { functionId: fn?.id, limit: 500 }, fn !== null);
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
  const workItems = fnWork.data?.items ?? [];
  const published = workItems.filter(isPublishedWork).sort((a, b) => Date.parse(b.sentOutAt!) - Date.parse(a.sentOutAt!));
  // The open work products of the types the function tracks, counted by type. A deliverable never counts here.
  const products = countByLabel(workItems.filter((item) => !item.type.isDeliverable && isOpenWork(item)));
  const approver = me.data?.user?.displayName ?? t("you");
  const platform = platformOf(solution.data, fn.id, tasks);
  const connections = connectionStates(solution.data, fn.id, tasks);
  const teamAgents = (agents.data ?? []).filter((agent: Agent) => team?.team.agentIds.includes(agent.id));
  // The board belongs to the team, so a function with no team to read has no board to open.
  const teamPath = team ? teamHref(company.slug, team.team.slug) : `/c/${company.slug}`;
  const boardHref = team ? teamHref(company.slug, team.team.slug, "board") : null;
  const stages = pipeline.data?.stages ?? [];
  // The last stage holds nothing open: what reaches it is finished. So it counts what the week sent out or closed.
  const boxes = stripBoxes(stages, workItems, Date.now());

  const fnWaiting = (team?.waiting ?? [])
    .filter((group) => group.businessFunctionId === fn.id)
    .reduce((total, group) => total + group.questions.length + group.rules.length, 0);
  const sentBack = items.filter((item: Task) => team?.changingTaskIds.has(item.id)).length;
  const ruleItems = rules.data?.items ?? [];
  const status = fn.status === "paused" ? t("statusPaused") : fn.status === "setting_up" ? t("statusSettingUp") : t("statusRunning");
  const agentHref = (agent: Agent) => (team ? teamHref(company.slug, team.team.slug, `agents/${agent.id}`) : `/c/${company.slug}/agents/${agent.id}`);

  return (
    <PageContainer>
      {/* The team, then the function. A team named after its one function is named once. */}
      {team ? (
        <PageHeader title={team.team.name} titleHref={teamHref(company.slug, team.team.slug)} crumbs={team.team.name === fn.name ? [] : [{ label: fn.name }]} />
      ) : (
        <PageHeader title={fn.name} />
      )}

      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[10.5px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">
            <span className={cn("inline-block size-1.5 rounded-full", fn.status === "running" ? "bg-success" : fn.status === "paused" ? "bg-muted-foreground" : "bg-warning")} aria-hidden />
            {status}
            {platform ? (
              <Badge variant="outline" data-testid="platform-chip">
                {platform}
              </Badge>
            ) : null}
          </div>
          <h2 className="mt-2 text-[32px] font-semibold leading-tight tracking-[-0.02em] text-foreground">{fn.name}</h2>
          <p className="mt-1 text-[13px] text-muted-foreground">
            {deliverableLabels(fn).join(", ")}
            {promises(fn) ? (
              <>
                {deliverableLabels(fn).length > 0 ? " · " : null}
                <span data-testid="commitment">
                  <CommitmentLine fn={fn} />
                </span>
              </>
            ) : null}
          </p>
        </div>
        <div className="flex items-center gap-3 rounded-xl border border-border bg-card px-4 py-2.5">
          <div className="flex -space-x-1.5" aria-hidden>
            {teamAgents.slice(0, 4).map((agent: Agent) => (
              <Initial key={agent.id} name={agentLabel(agent) ?? agent.name} className="size-7 ring-2 ring-card" />
            ))}
          </div>
          <div>
            <div className="text-[10.5px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">{t("agentCount", { count: teamAgents.length })}</div>
            <div className="text-[12.5px] font-medium text-foreground">{t("approvesAll", { approver })}</div>
          </div>
        </div>
      </header>

      {/* Task 9.5: the page opens with the plan. */}
      <PlanHero fn={fn} />

      {teamAgents.length > 0 ? (
        <section data-testid="agent-team" className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 lg:flex-row lg:items-center">
          <div className="shrink-0 lg:w-56">
            <div className="text-[10.5px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">{t("agentTeam")}</div>
            <div className="mt-0.5 text-[12.5px] font-medium text-foreground">{t("agentTeamLine")}</div>
          </div>
          <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {teamAgents.map((agent: Agent) => {
              const running = agent.runtime.runningRuns > 0;
              return (
                <Link key={agent.id} href={agentHref(agent)} className="flex min-w-0 items-center gap-3 rounded-lg border border-border px-3 py-2.5 hover:border-foreground/30">
                  <Initial name={agentLabel(agent) ?? agent.name} className="size-8" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium text-foreground">{agentLabel(agent)}</span>
                    <span className="block truncate text-[11px] text-muted-foreground">{agent.title}</span>
                  </span>
                  <span className={cn("size-2 shrink-0 rounded-full", running ? "bg-success" : "bg-border")} title={running ? t("agentRunning") : t("agentIdle")} aria-label={running ? t("agentRunning") : t("agentIdle")} />
                </Link>
              );
            })}
          </div>
        </section>
      ) : null}

      {/* Task 11: a measure nothing has read takes no tile. */}
      <KpiTiles functionId={fn.id} published={published.length} onlyRead />

      {/* Task 11: the stages show only when the function has them. */}
      {stages.length > 0 ? (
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
          {/* One column per stage. A fixed grid of five left grey boxes beside a strip of four. */}
          <div className="flex flex-wrap gap-px overflow-hidden rounded-xl border border-border bg-border" data-testid="pipeline-stages">
            {boxes.map(({ stage, count }) => (
              <div key={stage.id} className="min-w-32 flex-1 bg-card p-3" data-testid="pipeline-stage">
                <div className="truncate text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{stage.name}</div>
                <div className="mt-1 text-[22px] font-semibold leading-[22px] tabular-nums text-foreground">{count}</div>
                <div className="mt-1 truncate text-[11px] text-muted-foreground">{stage.isTerminal ? t("stagePublishedThisWeek") : (stage.ownerAgentName ?? t("nobodyOwns"))}</div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* Only a clock slot promise has slots to show. Its numbers above judge a rate or a response window. */}
      {fn.commitment?.kind === "clock_slot" ? <PublishSlots companyId={company.id} functionId={fn.id} commitment={fn.commitment} /> : null}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          {/* UX spec section 5.3: the left column holds what the team learned. */}
          <TeamLearned functions={[fn]} />
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <section data-testid="final-approver" className="flex flex-col gap-4 rounded-xl border border-border bg-card p-5">
            <div className="flex items-center gap-3">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-foreground text-[13px] font-semibold text-background" aria-hidden>
                {initialsOf(approver)}
              </span>
              <div className="min-w-0">
                <div className="text-[10.5px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">{t("finalApprover")}</div>
                <div className="truncate text-[16px] font-medium text-foreground">{approver}</div>
              </div>
            </div>
            <p data-testid="who-approves" className="text-[12px] text-muted-foreground">{t("approverLine", { approver })}</p>
            <dl className="grid grid-cols-3 divide-x divide-border border-t border-border pt-4 text-center">
              <Stat testId="stat-approved" label={t("statApproved")} value={published.length} />
              <Stat testId="stat-sent-back" label={t("statSentBack")} value={sentBack} />
              <Stat testId="stat-waiting" label={t("statWaiting")} value={fnWaiting} />
            </dl>
          </section>

          <section data-testid="rules-here" className="flex flex-col gap-3 rounded-xl border border-border bg-card p-5">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-[15px] font-semibold text-foreground">{t("rulesHere")}</h3>
              {ruleItems.length > 0 ? <Badge variant="neutral">{ruleItems.length}</Badge> : null}
            </div>
            <ul className="flex flex-col divide-y divide-border">
              {rules.data && ruleItems.length === 0 ? <li className="text-[12px] text-muted-foreground">{t("noRulesHere")}</li> : null}
              {ruleItems.slice(0, RULES_ON_THE_PAGE).map((rule) => (
                <li key={rule.id} className="flex items-start gap-3 py-2.5 first:pt-0">
                  <span className={cn("mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md [&_svg]:size-3.5", serverHolds(rule) ? "bg-warning/10 text-warning" : "bg-primary/10 text-primary")} aria-hidden>
                    {serverHolds(rule) ? <ShieldCheck /> : <Check />}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[12.5px] text-foreground">{rule.text}</span>
                    <span className="block text-[11px] text-muted-foreground">{rule.status === "proposed" ? tr("proposed") : serverHolds(rule) ? tr("serverHolds") : tr("agentsCheck")}</span>
                  </span>
                </li>
              ))}
            </ul>
            {team ? (
              <Link href={`${teamHref(company.slug, team.team.slug, "settings")}#rules`} className="self-center text-[12px] font-medium text-primary hover:underline">
                {ruleItems.length > RULES_ON_THE_PAGE ? t("showAllRules", { count: ruleItems.length }) : t("seeRules")}
              </Link>
            ) : null}
          </section>

          <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-5">
            <div className="text-[10.5px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">{t("connections")}</div>
            {connections.length === 0 ? (
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[14px] font-medium text-foreground">{t("runsOnItsOwn")}</div>
                  <p className="text-[12px] text-muted-foreground">{t("noConnections")}</p>
                </div>
                <Badge variant="success">
                  <Check className="mr-1 size-3" aria-hidden />
                  {t("ready")}
                </Badge>
              </div>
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
          </section>

          {/* Part 1: the open setup tasks that hold nothing. They never count in Waiting on you. */}
          <WaysToDoBetter functionId={fn.id} />

          {/* The work products the function tracks are a count behind one link to the Work page. They never appear beside a deliverable. */}
          <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-5" data-testid="work-products">
            <div className="text-[10.5px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">{t("workProducts")}</div>
            <p className="text-[12px] text-muted-foreground">{t("workProductsNote")}</p>
            <ul className="flex flex-col gap-1">
              {products.length === 0 ? <li className="text-[13px] text-muted-foreground">{t("noWorkProducts")}</li> : null}
              {products.slice(0, 5).map((row) => (
                <li key={row.label} className="flex items-center justify-between gap-3 text-[13px]">
                  <span className="min-w-0 truncate text-foreground">{row.label}</span>
                  <span className="shrink-0 tabular-nums text-foreground">{row.count}</span>
                </li>
              ))}
            </ul>
            <Link href={team ? teamHref(company.slug, team.team.slug, "work") : teamPath} className="text-[12px] text-primary hover:underline">
              {t("openWork")}
            </Link>
          </section>
        </div>
      </div>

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
              rows={published.slice(0, DELIVERABLES_ON_THE_PAGE).map((item: WorkProductListItem) => ({
                item: { id: item.id, title: item.title },
                href: workProductPath(company.slug, item.id),
                functionName: fn.name,
                state: item.type.label,
                waitingOn: null,
                at: item.sentOutAt ?? item.updatedAt,
              }))}
            />
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {published.slice(0, DELIVERABLES_ON_THE_PAGE).map((item: WorkProductListItem, index: number) => (
                <SentOutCard key={item.id} slug={company.slug} item={item} fn={fn} index={index} />
              ))}
            </div>
          )}
        </section>
      ) : null}

      {/* The delete plan of 2026-11-02, Task 7: the delete sits at the foot. After it, the page goes to the team. */}
      <DeleteSection kind="function" id={fn.id} name={fn.name} next={teamPath} />
    </PageContainer>
  );
}

/** The first letter of each of the first two words: "Chris Latimer" gives "CL". */
const initialsOf = (name: string): string =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join("");

/** An agent's first letter in a circle. */
function Initial({ name, className }: { name: string; className?: string }) {
  return <span className={cn("flex shrink-0 items-center justify-center rounded-full bg-primary/10 text-[11px] font-semibold text-primary", className)}>{name.charAt(0).toUpperCase()}</span>;
}

/** One figure of the approver card: the number over its name. */
function Stat({ testId, label, value }: { testId: string; label: string; value: number }) {
  return (
    <div data-testid={testId} className="flex flex-col items-center gap-0.5">
      <dd className="text-[20px] font-semibold tabular-nums text-foreground">{value}</dd>
      <dt className="text-[11px] text-muted-foreground">{label}</dt>
    </div>
  );
}

/** Work products counted by their type's name, largest count first. */
function countByLabel(items: readonly WorkProductListItem[]): { label: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(item.type.label, (counts.get(item.type.label) ?? 0) + 1);
  return [...counts.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count);
}
