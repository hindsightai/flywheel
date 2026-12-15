"use client";

import { useLocale, useTranslations } from "next-intl";
import { leadFirst, type BusinessFunction, type Rule } from "@hindsight-os/shared";
import { AgentAvatar } from "@/components/agent-character/agent-avatar";
import { useCompany } from "@/components/company-context";
import { Markdown } from "@/components/markdown";
import { ErrorState } from "@/components/error-state";
import { WaysToDoBetter } from "@/components/improvements/ways-to-do-better";
import { teamHref } from "@/components/nav-items";
import { DeleteSection } from "@/components/removal/delete-section";
import { Link } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { useMe } from "@/lib/api/me";
import { usePipeline } from "@/lib/api/pipelines";
import { useRules } from "@/lib/api/rules";
import { useSolution } from "@/lib/api/solutions";
import { useFunctionTasks, useTeams } from "@/lib/api/teams";
import { connectionStates } from "@/lib/team-work";
import { showsGallery } from "@/lib/traits";
import { CommitmentLine, promises } from "./commitment";
import { FunctionTools } from "./function-tools";
import { PublishSlots } from "./publish-slots";
import { WorkMemorySection } from "./work-memory-settings";

const heading = "text-[22px] font-semibold leading-tight tracking-tight";
const linkStyle = "text-sm text-primary underline decoration-primary/50 underline-offset-4 hover:decoration-current";
const disclosure = "cursor-pointer py-2 text-sm font-medium text-primary";

/** Each active send-out hold applies. The smallest sample interval asks for the most reviews. */
function reviewInterval(rules: readonly Rule[]) {
  const holds = rules.filter((rule) => rule.act === "send_out_deliverable" && rule.effect === "hold" && rule.status === "active" && rule.retiredAt === null);
  return holds.length ? Math.min(...holds.map((rule) => rule.setting?.sampleOneIn ?? 1)) : null;
}

function Workflow({ id, multiple }: { id: string; multiple: boolean }) {
  const company = useCompany();
  const t = useTranslations("functionOperating");
  const tf = useTranslations("businessFunction");
  const pipeline = usePipeline(company.id, id);
  if (pipeline.isError) return <ErrorState error={pipeline.error} onRetry={pipeline.refetch} />;
  if (!pipeline.data) return null;
  const stages = [...pipeline.data.stages].sort((a, b) => a.position - b.position);
  return (
    <section className="min-w-0">
      <h2 className={heading}>{multiple ? pipeline.data.name : t("workflow")}</h2>
      <ol data-testid="pipeline-stages" className="mt-4">
        {stages.map((stage) => (
          <li key={stage.id} data-testid="pipeline-stage" className="relative pb-5 pl-8 before:absolute before:top-2 before:left-1 before:size-2.5 before:rounded-full before:border-2 before:border-success after:absolute after:top-6 after:bottom-0 after:left-[8px] after:w-px after:bg-success/30 last:after:hidden">
            <div className="flex flex-wrap items-baseline gap-x-3">
              <h3 className="text-[17px] font-semibold tracking-tight">{stage.name}</h3>
              <span className="text-[13px] text-muted-foreground">{stage.ownerAgentName ?? tf("nobodyOwns")}</span>
            </div>
            {stage.description.trim() && <details className="mt-1">
              <summary className="w-fit cursor-pointer rounded-sm py-1 text-sm text-primary hover:underline">
                {t("instructions")}<span className="sr-only"> · {stage.name}</span>
              </summary>
              <Markdown className="mt-2 max-w-prose text-sm" slug={company.slug} topHeading={4}>{stage.description}</Markdown>
            </details>}
          </li>
        ))}
      </ol>
      <Link className={linkStyle} href={`/c/${company.slug}/pipelines/${id}/settings`}>{t("stageSettings")}</Link>
    </section>
  );
}

function zoneName(locale: string, zone: string) {
  try {
    const parts = new Intl.DateTimeFormat(locale, { timeZone: zone, timeZoneName: "longGeneric" }).formatToParts();
    return parts.find((part) => part.type === "timeZoneName")?.value ?? zone;
  } catch {
    return zone;
  }
}

function Cadence({ fn }: { fn: BusinessFunction }) {
  const t = useTranslations("functionOperating");
  const locale = useLocale();
  const promise = fn.commitment;
  if (!promise || !promises(fn)) return null;
  const clock = promise.kind === "clock_slot" && promise.times.length > 0;
  const times = clock ? promise.times.map((time) => new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", timeZone: "UTC" }).format(new Date(`2000-01-01T${time}:00Z`))) : [];
  return (
    <section className="space-y-1">
      <h3 className="text-[17px] font-semibold">{t("cadence")}</h3>
      <p data-testid="commitment" className="text-[23px] leading-tight font-semibold tracking-tight">{clock ? times.join(", ") : <CommitmentLine fn={fn} />}</p>
      {clock && <p className="text-sm text-muted-foreground">{promise.timezone ? t("dailyInZone", { zone: zoneName(locale, promise.timezone) }) : t("daily")}</p>}
      {promise.wipCap !== null && <p className="pt-1 text-[13px] text-muted-foreground">{t("cap", { count: promise.wipCap })}</p>}
    </section>
  );
}

export function FunctionOperatingView({ fn }: { fn: BusinessFunction }) {
  const t = useTranslations("functionOperating");
  const tf = useTranslations("businessFunction");
  const company = useCompany();
  const teams = useTeams(company.id);
  const agents = useAgents(company.id);
  const tasks = useFunctionTasks(company.id);
  const solution = useSolution(fn.solutionKey);
  const me = useMe();
  const rules = useRules(company.id, fn.id);
  const team = teams.data?.items.find((item) => item.id === fn.teamId);
  const teamPath = team ? teamHref(company.slug, team.slug) : null;
  const leadId = fn.leadAgentId ?? team?.leadAgentId;
  const members = leadFirst((agents.data ?? []).filter((agent) => team?.agentIds.includes(agent.id) && agent.status !== "retired" && agent.status !== "pending_approval"), leadId, (agent) => agent.id);
  const pipelines = [...new Set([fn.pipelineId, ...fn.deliverableTypes.map((type) => type.pipelineId)].filter((id): id is string => id !== null))];
  const interval = rules.data && reviewInterval(rules.data.items);
  const approver = me.data?.user.displayName ?? tf("you");
  const readTypes = fn.deliverableTypes.filter((type) => type.isDeliverable && type.resultAfterHours !== null);
  const publishedHref = teamPath && showsGallery(fn) ? `${teamPath}/published` : null;

  return (
    <div className="space-y-6">
      {members.length > 0 && teamPath && (
        <section className="border-b border-border pb-4" data-testid="agent-team">
          <h2 className={heading}>{t("team")}</h2>
          <ul className="mt-2 grid grid-cols-[repeat(auto-fit,minmax(min(235px,100%),1fr))] gap-x-3 gap-y-1">
            {members.map((agent) => {
              const role = solution.data?.roles.find((entry) => entry.name === agent.name && entry.title === agent.title);
              return (
                <li key={agent.id}>
                  <Link href={`${teamPath}/agents/${agent.id}`} className="group flex items-center gap-2.5 rounded-md px-1 py-2 hover:bg-muted">
                    <span aria-hidden><AgentAvatar id={agent.id} name={agent.name} size="lg" /></span>
                    <span className="min-w-0 break-words">
                      <strong className="text-[15px] font-semibold group-hover:underline">{agent.name}</strong>
                      {agent.id === leadId && <span className="ml-2 text-[13px] text-success-text">{t("lead")}</span>}
                      <span className="block text-[13px] leading-5 text-muted-foreground">{role?.job ?? agent.title}</span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.75fr)_minmax(205px,.8fr)] lg:gap-12">
        <div className="min-w-0 space-y-4">
          {pipelines.map((id) => <Workflow key={id} id={id} multiple={pipelines.length > 1} />)}
          {teamPath && (
            <div className="flex flex-wrap gap-x-5 gap-y-2 border-t border-border pt-3">
              <Link className={linkStyle} href={`${teamPath}/board`}>{t("board")}</Link>
              <Link className={linkStyle} href={`${teamPath}/work`}>{t("work")}</Link>
            </div>
          )}
        </div>
        <div className="min-w-0 divide-y divide-border rounded-xl border border-border bg-card px-5 [&>section]:py-4">
          <Cadence fn={fn} />
          <section data-testid="final-approver" className="space-y-2">
            <h3 className="text-[17px] font-semibold">{t("approval")}</h3>
            {rules.isError && <ErrorState error={rules.error} onRetry={rules.refetch} />}
            {interval !== undefined && (
              <p data-testid="who-approves" className="text-sm leading-relaxed text-muted-foreground">
                {interval === null ? tf("noApproverLine") : interval === 1 ? tf("approverLine", { approver }) : tf("approverSampleLine", { approver, count: interval })}
              </p>
            )}
            {team && (
              <div className="flex flex-wrap gap-x-4 gap-y-2">
                {interval != null && <Link className={linkStyle} href={`/c/${company.slug}/inbox?team=${encodeURIComponent(team.slug)}`}>{t("inbox")}</Link>}
                <Link className={linkStyle} href={teamHref(company.slug, team.slug, "settings/rules")}>{t("approvalRules")}</Link>
              </div>
            )}
          </section>
          {(readTypes.length > 0 || publishedHref) && (
            <section className="space-y-2">
              <h3 className="text-[17px] font-semibold">{t("after")}</h3>
              {readTypes.map((type) => {
                const hours = type.resultAfterHours!;
                const delay = hours > 0 && hours % 24 === 0 ? t("days", { count: hours / 24 }) : t("hours", { count: hours });
                return <p key={type.id} className="text-sm leading-relaxed text-muted-foreground">{t("results", { type: type.label, delay })}</p>;
              })}
              {publishedHref && <Link className={linkStyle} href={publishedHref}>{tf("publishedWork")}</Link>}
            </section>
          )}
        </div>
      </div>

      <div className="divide-y divide-border border-t border-border">
        {fn.commitment?.kind === "clock_slot" && (
          <details>
            <summary className={disclosure}>{t("slots")}</summary>
            <div className="py-3"><PublishSlots companyId={company.id} functionId={fn.id} commitment={fn.commitment} /></div>
          </details>
        )}
        <details>
          <summary className={disclosure}>{t("settings")}</summary>
          <div className="space-y-4 py-3">
            <FunctionTools teamPath={teamPath} companyId={company.id} slug={company.slug} functionId={fn.id} states={connectionStates(solution.data, fn.id, tasks.data ?? [])} />
            <WaysToDoBetter functionId={fn.id} kind="ask" />
            <WorkMemorySection slug={company.slug} companyId={company.id} fn={fn} />
          </div>
        </details>
        <details>
          <summary className={disclosure}>{t("remove")}</summary>
          <DeleteSection kind="function" id={fn.id} name={fn.name} next={teamPath ?? `/c/${company.slug}`} />
        </details>
      </div>
    </div>
  );
}
