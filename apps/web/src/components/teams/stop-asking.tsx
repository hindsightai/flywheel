"use client";

import { useTranslations } from "next-intl";
import type { Rule, RuleHolding } from "@hindsight-os/shared";
import { useRuleHolding, useStopHolding } from "@/lib/api/rules";
import { AskOnce } from "@/components/teams/ask-once";

type T = ReturnType<typeof useTranslations<"rules">>;

/**
 * The question before a stop, in words: where the rule applies, how many requests go ahead now, and which of them
 * nobody can undo. A rule that holds only the request the person reads says that this one goes ahead too.
 */
export function stopQuestion(t: T, holding: RuleHolding): string {
  const where = holding.scope === "function" && holding.functionName ? t("stop.question.function", { name: holding.functionName }) : t("stop.question.organization");
  const onlyThis = holding.here !== null && holding.total === 1 && holding.here === 1;
  const count = onlyThis
    ? t("stop.onlyThis")
    : holding.here !== null && holding.elsewhere !== null && holding.elsewhere > 0
      ? t("stop.split", { total: holding.total, here: holding.here, elsewhere: holding.elsewhere })
      : t("stop.total", { total: holding.total });
  const acts = holding.cannotUndo.map((act) => {
    const label = t(`act.${act}`);
    return label.charAt(0).toLowerCase() + label.slice(1);
  });
  const undo = acts.length > 0 ? t("stop.cannotUndo", { acts: new Intl.ListFormat("en", { type: "conjunction" }).format(acts) }) : null;
  return [where, count, undo].filter((part) => part !== null).join(" ");
}

/**
 * "Stop asking" with one confirm. The card and the rules screen both use it. The server drops the rule and lets
 * go ahead each request that no rule holds now, in every function the rule covers. So the confirm counts them first.
 * `requestId` is the request the person reads, so the count splits into here and elsewhere.
 */
export function StopAskingConfirm({ companyId, ruleId, requestId, onStopped, onKeep, className }: { companyId: string; ruleId: string; requestId: string | null; onStopped: (rule: Rule) => void; onKeep: () => void; className?: string }) {
  const t = useTranslations("rules");
  const holding = useRuleHolding(companyId, ruleId, requestId);
  const stop = useStopHolding(companyId);
  const question = holding.data ? stopQuestion(t, holding.data) : holding.isError ? t("stop.unknown") : t("stop.counting");
  return (
    <div data-testid="stop-asking-confirm" className={className}>
      <AskOnce question={question} act={t("stop.act")} keep={t("stop.keep")} danger={(holding.data?.cannotUndo.length ?? 0) > 0} pending={stop.isPending || holding.isPending} onAct={() => stop.mutate(ruleId, { onSuccess: onStopped })} onKeep={onKeep} />
    </div>
  );
}
