"use client";

import { Minus, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import type { GoalDetail, KeyResult, KeyResultUnit } from "@hindsight-os/shared";
import { Badge, Button, IconButton, SectionLabel } from "@hindsight-os/ui";
import { useAgents } from "@/lib/api/agents";
import { useAgreeOkr, useSendToChief } from "@/lib/api/chief";
import { usePatchKeyResult } from "@/lib/api/key-results";
import { formatDate, formatMoney } from "@/lib/format";

export interface OkrBoardProps {
  /** The draft goal with its key results. */
  goal: GoalDetail;
  /** True from `team_pending` on: the board stops asking "That's right, Chief". */
  agreed: boolean;
  companyId: string;
  /** Called when a board action has gone through; the desk uses it to poll briskly for the run it starts. */
  onActed?: (() => void) | undefined;
}

/** The spec's rule for an objective: a sentence with no digits. A digit means a key result has climbed into the headline. */
export const hasDigit = (title: string): boolean => /\d/.test(title);

const PERCENT_STEP = 5;
const PERCENT_CAP = 100;

/**
 * One notch of the stepper: a power of ten one order below the target (500 steps by 10, 2,000 by 100), never below
 * one; percentages step by five. The Boss nudges a number, she does not type one — a different number is said in words.
 */
export function stepFor(target: number, unit: KeyResultUnit): number {
  if (unit === "%") return PERCENT_STEP;
  return Math.max(1, 10 ** (Math.floor(Math.log10(target)) - 1));
}

/** The target after a notch down or up, kept positive and, for a percentage, under the cap. */
export function steppedTarget(target: number, unit: KeyResultUnit, direction: -1 | 1): number {
  const step = stepFor(target, unit);
  const next = Math.round((target + direction * step) * 1e6) / 1e6;
  if (next < 1) return 1;
  if (unit === "%" && next > PERCENT_CAP) return PERCENT_CAP;
  return next;
}

const count = new Intl.NumberFormat("en-US");

/** A key result's number in its unit: `500`, `55%`, `3/wk`, `12/mo`, `$1,000.00`. */
export function formatKeyResultValue(value: number, unit: KeyResultUnit): string {
  switch (unit) {
    case "%":
      return `${count.format(value)}%`;
    case "/wk":
    case "/mo":
      return `${count.format(value)}${unit}`;
    case "usd":
      return formatMoney(value * 100);
    case "count":
      return count.format(value);
  }
}

/**
 * The OKR board under the transcript. While the draft is open the Boss can nudge a target and either agree or send
 * the whole thing back smaller; the objective's words are changed in conversation, not here. Once agreed the board is
 * the record: fixed targets, and the owners the approved team brought.
 */
export function OkrBoard({ goal, agreed, companyId, onActed }: OkrBoardProps) {
  const t = useTranslations("chief");
  const patch = usePatchKeyResult(companyId);
  const send = useSendToChief(companyId);
  const agree = useAgreeOkr(companyId);
  // Owners are agents once the team is hired. The company's agents are one list, fetched only when there is a name to look up.
  const hasAgentOwner = goal.keyResults.some((kr) => kr.owner?.kind === "agent");
  const agents = useAgents(companyId, { enabled: hasAgentOwner });
  const busy = patch.isPending || send.isPending || agree.isPending;
  const acted = () => onActed?.();

  const ownerLine = (kr: KeyResult): string => {
    if (!kr.owner) return t(agreed ? "okr.owned" : "okr.ownerTeam");
    const name = kr.owner.kind === "agent" ? agents.data?.find((agent) => agent.id === kr.owner?.id)?.name : undefined;
    return name ? t("okr.ownerName", { name }) : t("okr.owned");
  };
  const nudge = (kr: KeyResult, direction: -1 | 1) => {
    patch.mutate({ keyResultId: kr.id, patch: { target: steppedTarget(kr.target, kr.unit, direction) } }, { onSuccess: acted });
  };
  const smaller = () => send.mutate(t("okr.makeSmallerMessage"), { onSuccess: acted });
  const thatsRight = () => agree.mutate(undefined, { onSuccess: acted });

  return (
    <section aria-labelledby="okr-board" data-testid="okr-board" data-agreed={agreed} className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
      <SectionLabel id="okr-board" action={<Badge variant={agreed ? "success" : "neutral"}>{t(agreed ? "okr.agreed" : "okr.draft")}</Badge>}>
        {t("okr.heading")}
      </SectionLabel>
      <div className="flex flex-col gap-1">
        <h2 className="text-[15px] font-medium leading-[21px] text-foreground">{goal.title}</h2>
        {!agreed && hasDigit(goal.title) ? (
          <p role="note" data-testid="okr-digit-flag" className="text-[12px] leading-[17px] text-warning">
            {t("okr.digitFlag")}
          </p>
        ) : null}
      </div>
      <ul aria-label={t("okr.keyResults")} className="flex flex-col divide-y divide-border/40">
        {goal.keyResults.map((kr) => (
          <li key={kr.id} data-testid="okr-key-result" className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0">
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="text-[13px] font-medium leading-[19px] text-foreground">{kr.metric}</span>
              <span className="text-[12px] leading-[17px] tabular-nums text-muted-foreground">
                {t("okr.progress", { current: formatKeyResultValue(kr.current, kr.unit), target: formatKeyResultValue(kr.target, kr.unit), date: formatDate(kr.dueDate) })}
              </span>
              <span className="text-[12px] leading-[17px] text-muted-foreground">{ownerLine(kr)}</span>
            </div>
            {!agreed ? (
              <div className="flex shrink-0 items-center gap-1" role="group" aria-label={kr.metric}>
                <IconButton variant="outline" aria-label={t("okr.lower", { metric: kr.metric })} disabled={busy || kr.target <= 1} onClick={() => nudge(kr, -1)}>
                  <Minus />
                </IconButton>
                <IconButton variant="outline" aria-label={t("okr.raise", { metric: kr.metric })} disabled={busy || (kr.unit === "%" && kr.target >= PERCENT_CAP)} onClick={() => nudge(kr, 1)}>
                  <Plus />
                </IconButton>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {!agreed ? (
        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={smaller}>
            {t("okr.makeSmaller")}
          </Button>
          <Button type="button" size="sm" disabled={busy} onClick={thatsRight}>
            {t("okr.agree")}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
