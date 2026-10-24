"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { SupervisorLimits } from "@hindsight-os/shared";
import { Badge, Button, Input, Label, Switch } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { useSaveSupervisorLimits, useSupervisorActions, useSupervisorFindings, useSupervisorLimits } from "@/lib/api/supervision";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { ErrorState } from "@/components/error-state";
import { companyHref } from "@/components/nav-items";
import { TableSkeleton } from "@/components/page-skeleton";
import { formatDateTime } from "@/lib/format";

const SWITCHES = ["mayReassign", "mayWakeWithInstructions", "mayPauseAgents", "mayCancelRuns", "mayForceRelease"] as const;
const NUMBERS = ["maxBudgetRaisePercent", "maxRunsPerHour", "pageAfterMinutes"] as const;
const SEVERITY_TONE = { info: "neutral", stuck: "warning", wrong: "destructive" } as const;

/** Who the supervisor is, what it may do on its own, what it found, and what the system did. */
export function SupervisorPage() {
  const company = useCompany();
  const t = useTranslations("supervisorPage");
  const agents = useAgents(company.id);
  const limits = useSupervisorLimits(company.id);
  const save = useSaveSupervisorLimits(company.id);
  const findings = useSupervisorFindings(company.id);
  const actions = useSupervisorActions(company.id);
  const [draft, setDraft] = useState<SupervisorLimits | null>(null);
  useEffect(() => {
    if (limits.data) setDraft(limits.data);
  }, [limits.data]);
  // P10a: the Chief of Staff supervises too (the supervising skill is granted at her hire), so she is listed here.
  const supervisors = (agents.data ?? []).filter((a) => (a.role === "supervisor" || a.role === "chief_of_staff") && a.status !== "retired");
  const byId = new Map((agents.data ?? []).map((a) => [a.id, a.name]));

  return (
    <PageContainer>
      <Link href={companyHref(company.slug, "settings")} className="text-[13px] text-muted-foreground underline-offset-4 hover:underline">
        {t("back")}
      </Link>
      <PageHeader title={t("title")} description={t("subtitle")} />

      <section className="flex flex-col gap-2" data-testid="supervisor-who">
        <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("who.heading")}</h2>
        {supervisors.length === 0 ? (
          <div className="flex flex-wrap items-center gap-3 rounded-[10px] border border-dashed border-border/60 p-3 text-[13px]">
            <span>{t("who.none")}</span>
            <Button size="sm" asChild>
              <Link href={companyHref(company.slug, "agents")}>{t("who.hire")}</Link>
            </Button>
          </div>
        ) : (
          <ul className="flex flex-col gap-1 text-[13px]">
            {supervisors.map((s) => (
              <li key={s.id} className="flex items-center gap-2">
                <Link href={companyHref(company.slug, `agents/${s.id}`)} className="font-medium underline-offset-4 hover:underline">
                  {s.name}
                </Link>
                <Badge variant={s.status === "active" ? "success" : "warning"}>{s.status}</Badge>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-3" data-testid="supervisor-limits">
        <div>
          <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("limits.heading")}</h2>
          <p className="text-[12px] text-muted-foreground">{t("limits.subtitle")}</p>
        </div>
        {limits.error ? (
          <ErrorState error={limits.error} onRetry={() => void limits.refetch()} />
        ) : !draft ? (
          <TableSkeleton rows={3} />
        ) : (
          <div className="flex flex-col gap-3">
            {SWITCHES.map((key) => (
              <div key={key} className="flex items-center gap-2">
                <Switch id={`limit-${key}`} checked={draft[key]} onCheckedChange={(next) => setDraft({ ...draft, [key]: next })} />
                <Label htmlFor={`limit-${key}`} className="text-[13px]">
                  {t(`limits.${key}`)}
                </Label>
              </div>
            ))}
            <div className="flex flex-wrap gap-4">
              {NUMBERS.map((key) => (
                <div key={key} className="flex w-[220px] flex-col gap-1">
                  <Label htmlFor={`limit-${key}`}>{t(`limits.${key}`)}</Label>
                  <Input id={`limit-${key}`} type="number" inputMode="numeric" value={draft[key]} onChange={(event) => setDraft({ ...draft, [key]: Number(event.target.value) })} />
                  <p className="text-[12px] text-muted-foreground">{t(`limits.${key}Hint`)}</p>
                </div>
              ))}
            </div>
            <Button size="sm" className="self-start" disabled={save.isPending} onClick={() => save.mutate(draft, { onSuccess: () => toast.success(t("limits.saved")) })}>
              {t("limits.save")}
            </Button>
          </div>
        )}
      </section>

      <section className="flex flex-col gap-2" data-testid="supervisor-findings">
        <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("findings.heading")}</h2>
        {findings.isPending ? (
          <TableSkeleton rows={2} />
        ) : findings.error ? (
          <ErrorState error={findings.error} onRetry={() => void findings.refetch()} />
        ) : findings.data.items.length === 0 ? (
          <p className="text-[12px] text-muted-foreground">{t("findings.none")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {findings.data.items.map((f) => (
              <li key={f.id} className="flex flex-col gap-1 rounded-[10px] border border-border/60 p-3 text-[13px]">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={SEVERITY_TONE[f.severity]}>{t(`findings.severity.${f.severity}`)}</Badge>
                  {f.subjectAgentId ? <span className="text-muted-foreground">{byId.get(f.subjectAgentId) ?? ""}</span> : null}
                  <span className="ml-auto text-[12px] text-muted-foreground">{formatDateTime(f.createdAt)}</span>
                </div>
                <p>{f.summary}</p>
                {f.resolution ? <p className="text-[12px] text-muted-foreground">{t("findings.resolution", { resolution: f.resolution })}</p> : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-2" data-testid="supervisor-actions">
        <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("actions.heading")}</h2>
        {actions.isPending ? (
          <TableSkeleton rows={2} />
        ) : actions.error ? (
          <ErrorState error={actions.error} onRetry={() => void actions.refetch()} />
        ) : actions.data.items.length === 0 ? (
          <p className="text-[12px] text-muted-foreground">{t("actions.none")}</p>
        ) : (
          <ul className="flex flex-col gap-1 text-[13px]">
            {actions.data.items.slice(0, 50).map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-2">
                <Badge variant="outline">{t(`actions.kind.${a.action}`)}</Badge>
                <span className="text-muted-foreground">{a.cause === "supervisor_judgement" ? t("actions.bySupervisor") : t("actions.byRules", { cause: a.cause })}</span>
                {a.agentId ? <span>{byId.get(a.agentId) ?? ""}</span> : null}
                <span className="ml-auto text-[12px] text-muted-foreground">{formatDateTime(a.createdAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </PageContainer>
  );
}
