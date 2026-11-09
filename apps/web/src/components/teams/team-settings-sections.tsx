"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Agent, BusinessFunction, Routine, Team } from "@hindsight-os/shared";
import { Badge, Button, SectionLabel, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useCostBreakdown } from "@/lib/api/costs";
import { usePatchTeam, useSetFunctionStatus } from "@/lib/api/teams";
import { formatMoney } from "@/lib/format";
import { useAgentLabel } from "@/components/actor-chip";
import { AgentAvatar } from "@/components/agent-character/agent-avatar";
import { useCompany } from "@/components/company-context";
import { agentsHref, functionHref } from "@/components/nav-items";

const CARD = "divide-y divide-border rounded-lg border border-border bg-card";
const ROW = "flex flex-wrap items-center justify-between gap-3 px-4 py-2.5";

/** The lead: the one agent a person asks about the whole team. Only an agent of the team can lead it. */
export function TeamLead({ team, members }: { team: Team; members: readonly Agent[] }) {
  const company = useCompany();
  const t = useTranslations("teamSettings");
  const patch = usePatchTeam(company.id);
  return (
    <div className="flex max-w-[480px] flex-col gap-1.5">
      <span className="text-[13px] font-medium text-foreground">{t("leadLabel")}</span>
      <Select
        value={team.leadAgentId ?? ""}
        disabled={members.length === 0 || patch.isPending}
        onValueChange={(leadAgentId) => {
          const name = members.find((agent) => agent.id === leadAgentId)?.name ?? "";
          patch.mutate({ teamId: team.id, patch: { leadAgentId } }, { onSuccess: () => toast.success(t("leadSet", { name })) });
        }}
      >
        <SelectTrigger aria-label={t("leadLabel")} className="w-full">
          <SelectValue placeholder={t("noLead")} />
        </SelectTrigger>
        <SelectContent>
          {members.map((agent) => (
            <SelectItem key={agent.id} value={agent.id}>
              {agent.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p className="text-[12px] text-muted-foreground">{t("leadHint")}</p>
    </div>
  );
}

/** Who is on the team, at a glance, and the way to the page where they are hired, led and taken out. */
export function TeamMembers({ team, members }: { team: Team; members: readonly Agent[] }) {
  const company = useCompany();
  const t = useTranslations("teamSettings");
  return (
    <section id="members" className="flex scroll-mt-4 flex-col gap-3">
      <SectionLabel count={members.length} action={<Link href={agentsHref(company.slug, team.slug)} className="text-primary hover:underline">{t("manageAgents")}</Link>}>
        {t("members")}
      </SectionLabel>
      <ul className={CARD}>
        {members.map((agent) => (
          <li key={agent.id} className={ROW}>
            <Link href={`${agentsHref(company.slug, team.slug)}/${agent.id}`} className="flex min-w-0 items-center gap-2.5 hover:underline">
              <AgentAvatar id={agent.id} name={agent.name} size="sm" />
              <span className="truncate text-[13px] text-foreground">{agent.name}</span>
              {team.leadAgentId === agent.id ? <Badge variant="neutral" className="px-1.5">{t("lead")}</Badge> : null}
            </Link>
            <span className="truncate text-[12px] text-muted-foreground">{agent.title}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The team's business functions, each with its status and the one switch that stops or starts its work. */
export function TeamFunctions({ functions }: { functions: readonly BusinessFunction[] }) {
  const company = useCompany();
  const t = useTranslations("teamSettings");
  const setStatus = useSetFunctionStatus(company.id);
  return (
    <section id="functions" className="flex scroll-mt-4 flex-col gap-3">
      <SectionLabel count={functions.length}>{t("functions")}</SectionLabel>
      <ul className={CARD}>
        {functions.map((fn) => (
          <li key={fn.id} className={ROW}>
            <div className="min-w-0">
              <Link href={functionHref(company.slug, fn.slug)} className="truncate text-[13px] font-medium text-foreground hover:underline">
                {fn.name}
              </Link>
              <p className="text-[12px] text-muted-foreground">{t(`status.${fn.status}`)}</p>
            </div>
            {fn.status === "setting_up" ? null : (
              <Button
                size="sm"
                variant="outline"
                disabled={setStatus.isPending}
                onClick={() => {
                  const next = fn.status === "running" ? "paused" : "running";
                  setStatus.mutate({ functionId: fn.id, status: next }, { onSuccess: () => toast.success(t(next === "paused" ? "paused" : "resumed", { name: fn.name })) });
                }}
              >
                {t(fn.status === "running" ? "pause" : "resume")}
              </Button>
            )}
          </li>
        ))}
      </ul>
      <p className="text-[12px] text-muted-foreground">{t("pauseHint")}</p>
    </section>
  );
}

/** The routines of this team's functions. Each row opens the routine, where its schedule and words change. */
export function TeamRoutines({ routines, late }: { routines: readonly Routine[]; late: number }) {
  const company = useCompany();
  const t = useTranslations("teamSettings");
  const agentLabel = useAgentLabel(company.id);
  return (
    <section id="routines" className="flex scroll-mt-4 flex-col gap-3">
      <SectionLabel count={routines.length}>{t("routines")}</SectionLabel>
      {late > 0 ? <p className="text-[13px] text-warning-text">{t("routinesMissed", { count: late })}</p> : null}
      {routines.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">{t("noRoutines")}</p>
      ) : (
        <ul className={CARD}>
          {routines.map((routine) => (
            <li key={routine.id}>
              <Link href={`/c/${company.slug}/routines/${routine.id}`} className={`${ROW} transition-colors hover:bg-accent/60`}>
                <div className="min-w-0">
                  <div className="truncate text-[13px] text-foreground">{routine.name}</div>
                  <div className="truncate text-[12px] text-muted-foreground">{(routine.agentId ? agentLabel({ id: routine.agentId, name: routine.agentName }) : null) ?? t("nobodyOwns")}</div>
                </div>
                <span className="shrink-0 text-[12px] text-muted-foreground">{routine.enabled ? t("routineActive") : t("routinePaused")}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * What the team's agents cost this month, together and one by one. A limit is set per agent, on the agent's Budget
 * page; the organization's limit covers every team. There is no limit for a team as a whole.
 */
export function TeamSpend({ team, members }: { team: Team; members: readonly Agent[] }) {
  const company = useCompany();
  const t = useTranslations("teamSettings");
  const breakdown = useCostBreakdown(company.id, "agent");
  const rowOf = new Map((breakdown.data?.rows ?? []).map((row) => [row.key, row]));
  const total = members.reduce((sum, agent) => sum + (rowOf.get(agent.id)?.costCents ?? 0), 0);
  // Work on a subscription costs nothing extra. "$0.00" read as no work at all, so it says the plan covered it.
  const included = members.some((agent) => (rowOf.get(agent.id)?.includedEventCount ?? 0) > 0);
  const amount = (cents: number, inPlan: boolean) => (cents === 0 && inPlan ? t("includedInPlan") : formatMoney(cents));
  return (
    <section id="spend" className="flex scroll-mt-4 flex-col gap-3">
      <SectionLabel>{t("spend")}</SectionLabel>
      <div className={CARD}>
        <div className={ROW}>
          <span className="text-[13px] text-foreground">{t("spentThisMonth")}</span>
          <span className="text-[15px] font-semibold tabular-nums text-foreground">{breakdown.data ? amount(total, included) : "—"}</span>
        </div>
        {members.map((agent) => (
          <div key={agent.id} className={ROW}>
            <Link href={`${agentsHref(company.slug, team.slug)}/${agent.id}/budget`} className="flex min-w-0 items-center gap-2.5 hover:underline">
              <AgentAvatar id={agent.id} name={agent.name} size="xs" />
              <span className="truncate text-[13px] text-foreground">{agent.name}</span>
            </Link>
            <span className="text-[13px] tabular-nums text-muted-foreground">{breakdown.data ? amount(rowOf.get(agent.id)?.costCents ?? 0, (rowOf.get(agent.id)?.includedEventCount ?? 0) > 0) : "—"}</span>
          </div>
        ))}
      </div>
      <p className="text-[12px] text-muted-foreground">
        {t("spendHint")}{" "}
        <Link href={`/c/${company.slug}/settings`} className="text-primary hover:underline">
          {t("organizationLimit")}
        </Link>
      </p>
    </section>
  );
}

/** Tools are connected once, for the organization. This says so, and where to choose which teams use each one. */
export function TeamTools() {
  const company = useCompany();
  const t = useTranslations("teamSettings");
  return (
    <p className="text-[13px] text-muted-foreground">
      {t("toolsHint")}{" "}
      <Link href={`/c/${company.slug}/connectors`} className="text-primary hover:underline">
        {t("openConnectors")}
      </Link>
    </p>
  );
}
