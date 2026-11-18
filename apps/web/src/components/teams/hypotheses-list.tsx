"use client";

import { useTranslations } from "next-intl";
import type { Hypothesis, HypothesisStatus } from "@hindsight-os/shared";

/** The order of the groups: the open hypotheses first, then the decided ones. */
const ORDER: readonly HypothesisStatus[] = ["testing", "proposed", "held", "failed", "dropped"];

/** PRD 5.2: the hypotheses of one function, grouped by status. A decided hypothesis shows its decision. */
export function HypothesesList({ hypotheses }: { hypotheses: readonly Hypothesis[] }) {
  const t = useTranslations("outcome.hypotheses");
  const groups = ORDER.map((status) => ({ status, rows: hypotheses.filter((row) => row.status === status) })).filter((group) => group.rows.length > 0);
  return (
    <div data-testid="hypotheses" className="flex flex-col gap-3">
      {groups.length === 0 ? <p className="text-[12px] text-muted-foreground">{t("none")}</p> : null}
      {groups.map((group) => (
        <div key={group.status} data-testid="hypothesis-group" data-status={group.status} className="flex flex-col gap-1">
          <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{t(`status.${group.status}`)}</span>
          <ul className="divide-y divide-border rounded-lg border border-border bg-card">
            {group.rows.map((row) => (
              <li key={row.id} data-testid="hypothesis-row" className="flex flex-col gap-0.5 px-3 py-2">
                <span className="text-[13px] font-medium text-foreground">{row.title}</span>
                <span className="text-[12px] text-muted-foreground">{row.statement}</span>
                {row.decision ? <span className="text-[12px] text-foreground">{row.decision}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
