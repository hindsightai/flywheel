"use client";

import { useId, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Agent } from "@hindsight-os/shared";
import { Button, Input } from "@hindsight-os/ui";
import { usePatchAgent } from "@/lib/api/agents";
import { Field, fieldControlProps } from "@/components/field";

/** The empty field means no limit, which is how a cap is turned off; anything that is not a positive number is the same. */
const toCap = (typed: string): number | null => {
  const value = Number(typed.trim());
  return typed.trim() !== "" && Number.isFinite(value) && value > 0 ? value : null;
};
const show = (value: number | null): string => (value === null ? "" : String(value));

/**
 * The two caps that stop an agent on its own clock, where the product already told the Boss to look.
 *
 * The sentence on a stopped task reads "work starts again tomorrow, or when you raise the limit on the agent's
 * page", and no page showed either limit. The Boss watched a company with a $2,500 budget stop at $5 a day per
 * agent, went to the agent's page, and found one monthly number that had nothing to do with it.
 *
 * Money is below runs because money is the one a budget already governs: these caps bound an agent's own clock,
 * and the company budget is the spending control. Most hires should leave the money field empty.
 */
export function DailyLimits({ companyId, agent }: { companyId: string; agent: Agent }) {
  const t = useTranslations("agents.limits");
  const patch = usePatchAgent(companyId, agent.id);
  const runsId = useId();
  const costId = useId();
  const [runs, setRuns] = useState(() => show(agent.heartbeat.maxDailyRuns));
  const [cost, setCost] = useState(() => show(agent.heartbeat.maxDailyCostCents === null ? null : agent.heartbeat.maxDailyCostCents / 100));

  const save = (event: FormEvent) => {
    event.preventDefault();
    const dollars = toCap(cost);
    patch.mutate(
      { heartbeat: { maxDailyRuns: toCap(runs), maxDailyCostCents: dollars === null ? null : Math.round(dollars * 100) } },
      { onSuccess: () => toast.success(t("saved")) },
    );
  };

  return (
    <form onSubmit={save} className="flex flex-col gap-4 rounded-lg border border-border bg-card p-[21px]">
      <div>
        <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("heading")}</h2>
        <p className="mt-1 text-[13px] leading-[19px] text-muted-foreground">{t("intro", { name: agent.name })}</p>
      </div>
      <div className="flex flex-wrap gap-4">
        <div className="min-w-[180px] flex-1">
          <Field id={runsId} label={t("runs")} hint={t("runsHint")}>
            <Input id={runsId} inputMode="numeric" value={runs} onChange={(e) => setRuns(e.target.value)} placeholder={t("none")} {...fieldControlProps(runsId, {})} />
          </Field>
        </div>
        <div className="min-w-[180px] flex-1">
          <Field id={costId} label={t("cost")} hint={t("costHint")}>
            <Input id={costId} inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} placeholder={t("none")} {...fieldControlProps(costId, {})} />
          </Field>
        </div>
      </div>
      <div>
        <Button type="submit" size="sm" disabled={patch.isPending}>
          {patch.isPending ? t("saving") : t("save")}
        </Button>
      </div>
    </form>
  );
}
