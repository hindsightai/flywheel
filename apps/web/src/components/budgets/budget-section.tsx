"use client";

import { useId, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { BudgetPolicy, BudgetScopeKind } from "@hindsight-os/shared";
import { Badge, Button, Input, Label, Switch } from "@hindsight-os/ui";
import { useBudgets, useSaveBudget } from "@/lib/api/budgets";
import { formatMoney } from "@/lib/format";
import { BudgetIncidentCard } from "@/components/budgets/budget-incident-card";
import { Disclosure } from "@/components/disclosure";
import { ErrorState } from "@/components/error-state";
import { Field, fieldControlProps } from "@/components/field";
import { CardSkeleton } from "@/components/page-skeleton";

/** Cents to the dollars the operator types: 1000 → "10", 250 → "2.5". The empty string means no limit. */
const toDollars = (cents: number): string => String(cents / 100);
/** Dollars back to whole cents; anything that is not a number is no limit at all, which is how a budget is turned off. */
const toCents = (dollars: string): number => {
  const value = Number(dollars.trim());
  return Number.isFinite(value) && value > 0 ? Math.round(value * 100) : 0;
};

const BAR_TONE: Record<BudgetPolicy["state"], string> = { ok: "bg-primary", warning: "bg-warning", hard_stop: "bg-danger" };

/**
 * One scope's budget: what the limit is, what has been spent against it, and the one field that changes it. Used on
 * the agent page's Budget tab, the project page, and company settings — the scope is the only difference.
 *
 * Everything else a policy carries (the warn threshold, the per-run hold, the hard stop, what to do with usage that
 * could not be priced) has a server default and lives behind More, so setting a budget asks for one number.
 */
export function BudgetSection({ companyId, scopeKind, scopeId }: { companyId: string; scopeKind: BudgetScopeKind; scopeId: string }) {
  const t = useTranslations("budgets");
  const budgets = useBudgets(companyId, { scopeKind, scopeId });

  if (budgets.isPending) return <CardSkeleton />;
  if (budgets.error) return <ErrorState error={budgets.error} onRetry={() => void budgets.refetch()} />;

  // The query is already scoped, so the first policy is this scope's; there is at most one per scope and window.
  const policy = budgets.data.policies[0] ?? null;
  // The overview's incidents are the whole company's, so they are matched to this scope here: another agent's hard stop
  // must never appear under this one's budget, where answering it would look like answering a question about this scope.
  const incident = budgets.data.incidents.find((open) => open.scopeKind === scopeKind && open.scopeId === scopeId) ?? null;
  const percent = policy && policy.amountCents > 0 ? Math.min(100, Math.round((policy.observedCents / policy.amountCents) * 100)) : 0;

  return (
    <section className="flex flex-col gap-4 rounded-[16px] border border-border bg-card p-[21px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("heading")}</h2>
        {policy?.state === "hard_stop" || policy?.pausedForBudget ? <Badge variant="destructive">{t("paused")}</Badge> : policy?.state === "warning" ? <Badge variant="warning">{t("nearLimit")}</Badge> : null}
      </div>

      <div className="flex flex-wrap items-baseline gap-3">
        <span className="text-[22px] font-semibold leading-[22px] tracking-[-0.55px] tabular-nums text-foreground">{policy ? formatMoney(policy.amountCents) : t("noLimit")}</span>
        {policy ? <span className="text-[13px] leading-[19px] text-muted-foreground">{t("spent", { amount: formatMoney(policy.observedCents) })}</span> : null}
      </div>

      {policy ? (
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
          <div className={`h-full rounded-full ${BAR_TONE[policy.state]}`} style={{ width: `${percent}%` }} />
        </div>
      ) : null}

      {/* A subscription-backed login reports no cost, so some usage genuinely has no price. Saying so is the only honest
          thing to do: folding it into the spend would read as money that was never charged. */}
      {policy && policy.unpricedEventCount > 0 ? <p className="text-[12px] leading-[17px] text-muted-foreground">{t("unpriced")}</p> : null}

      {incident ? <BudgetIncidentCard incident={incident} companyId={companyId} /> : null}

      {/* Keyed on the policy so a budget created or replaced elsewhere reloads the form, and a refetch after a save does not. */}
      <BudgetForm key={policy?.id ?? "new"} companyId={companyId} scopeKind={scopeKind} scopeId={scopeId} policy={policy} />
    </section>
  );
}

function BudgetForm({ companyId, scopeKind, scopeId, policy }: { companyId: string; scopeKind: BudgetScopeKind; scopeId: string; policy: BudgetPolicy | null }) {
  const t = useTranslations("budgets");
  const save = useSaveBudget(companyId);
  const base = useId();
  const [limit, setLimit] = useState(policy ? toDollars(policy.amountCents) : "");
  const [warnPercent, setWarnPercent] = useState(String(policy?.warnPercent ?? 80));
  const [reservation, setReservation] = useState(toDollars(policy?.reservationCents ?? 0));
  const [hardStop, setHardStop] = useState(policy?.hardStopEnabled ?? true);
  const [allowUnpriced, setAllowUnpriced] = useState(policy?.unpricedUsagePolicy === "allow");

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const warn = Number(warnPercent.trim());
    save.mutate(
      {
        scopeKind,
        scopeId,
        windowKind: "month",
        amountCents: toCents(limit),
        reservationCents: toCents(reservation),
        warnPercent: Number.isFinite(warn) && warn >= 1 && warn <= 99 ? Math.round(warn) : 80,
        hardStopEnabled: hardStop,
        unpricedUsagePolicy: allowUnpriced ? "allow" : "block",
      },
      { onSuccess: () => toast.success(t("saved")) },
    );
  };

  return (
    <form className="flex flex-col gap-4" onSubmit={onSubmit}>
      <Field id={`${base}-limit`} label={t("limit")} hint={t("limitHint")}>
        <Input id={`${base}-limit`} inputMode="decimal" value={limit} onChange={(event) => setLimit(event.target.value)} className="tabular-nums" {...fieldControlProps(`${base}-limit`, { hint: t("limitHint") })} />
      </Field>

      <Disclosure label={t("more")}>
        <Field id={`${base}-warn`} label={t("warnAt")} hint={t("warnAtHint")}>
          <Input id={`${base}-warn`} inputMode="numeric" value={warnPercent} onChange={(event) => setWarnPercent(event.target.value)} className="tabular-nums" {...fieldControlProps(`${base}-warn`, { hint: t("warnAtHint") })} />
        </Field>
        <Field id={`${base}-reservation`} label={t("reservation")} hint={t("reservationHint")}>
          <Input
            id={`${base}-reservation`}
            inputMode="decimal"
            value={reservation}
            onChange={(event) => setReservation(event.target.value)}
            className="tabular-nums"
            {...fieldControlProps(`${base}-reservation`, { hint: t("reservationHint") })}
          />
        </Field>
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor={`${base}-hard-stop`} className="text-[13px]">
            {t("hardStop")}
          </Label>
          <Switch id={`${base}-hard-stop`} checked={hardStop} onCheckedChange={setHardStop} />
        </div>
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor={`${base}-unpriced`} className="text-[13px]">
            {t("allowUnpriced")}
          </Label>
          <Switch id={`${base}-unpriced`} checked={allowUnpriced} onCheckedChange={setAllowUnpriced} />
        </div>
      </Disclosure>

      <div className="flex justify-end">
        <Button type="submit" size="sm" disabled={save.isPending}>
          {save.isPending ? t("saving") : t("save")}
        </Button>
      </div>
    </form>
  );
}
