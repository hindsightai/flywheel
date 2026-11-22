"use client";

import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { Rule, RuleHolding, RuleOffer } from "@hindsight-os/shared";
import { Button, cn } from "@hindsight-os/ui";
import { useAllowRuleTool, useDeclineRuleOffer, useRuleHolding, useStopHolding, useTakeRuleOffer } from "@/lib/api/rules";
import { useApiErrorMessage } from "@/lib/api/errors";
import { useCompany } from "@/components/company-context";
import { AskOnce } from "@/components/teams/ask-once";

type T = ReturnType<typeof useTranslations<"rules">>;

/**
 * The question before a stop, in words: where the rule applies, how many requests go ahead now, and which of them
 * nobody can undo. A rule that holds only the request the person reads says that this one goes ahead too.
 */
function stopQuestion(t: T, holding: RuleHolding): string {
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

/** The rule that the person stopped from a request's card. It is outside the organization's keys, so no reload drops it. */
export const stoppedAskingKey = (requestId: string) => ["stopped-asking", requestId] as const;

/**
 * "Stop asking" with one confirm. The card and the rules screen both use it. The server drops the rule and lets
 * go ahead each request that no rule holds now, in every function the rule covers. So the confirm counts them first.
 * `requestId` is the request the person reads, so the count splits into here and elsewhere.
 */
export function StopAskingConfirm({ companyId, ruleId, requestId, onStopped, onKeep, className }: { companyId: string; ruleId: string; requestId: string | null; onStopped: (rule: Rule) => void; onKeep: () => void; className?: string }) {
  const t = useTranslations("rules");
  const queryClient = useQueryClient();
  const holding = useRuleHolding(companyId, ruleId, requestId);
  // The stop lets the request go ahead, and the task can load again before the stop answers. Then the card shows the
  // resolved request, and this confirm has gone. The cache keeps the stopped rule by the request's id, so the resolved
  // card still says what the stop did.
  const stop = useStopHolding(companyId, (rule) => {
    if (!requestId) return;
    // No card may show yet to keep the entry. It stays for the session, so the resolved card finds it when it mounts.
    queryClient.setQueryDefaults(stoppedAskingKey(requestId), { gcTime: Infinity, staleTime: Infinity });
    queryClient.setQueryData<Rule>(stoppedAskingKey(requestId), rule);
  });
  const question = holding.data ? stopQuestion(t, holding.data) : holding.isError ? t("stop.unknown") : t("stop.counting");
  return (
    <div data-testid="stop-asking-confirm" className={className}>
      <AskOnce question={question} act={t("stop.act")} keep={t("stop.keep")} danger={(holding.data?.cannotUndo.length ?? 0) > 0} pending={stop.isPending || holding.isPending} onAct={() => stop.mutate(ruleId, { onSuccess: onStopped })} onKeep={onKeep} />
    </div>
  );
}

/** What an offer reads from its rule. A rule from the rules list and a rule from Waiting on you both carry it. */
export type OfferedRule = Pick<Rule, "id" | "businessFunctionId" | "cleanInARow" | "offers">;

/** "Approved 5 in a row with no change." Every surface that counts approvals says it in these words. */
export function useApprovedInARow(): (count: number) => string {
  const t = useTranslations("rules");
  return (count) => t("offer.earned", { count });
}

/**
 * The one "Stop asking" pattern. A hold that the person approved in a row with no change, as many times as the setting says, offers to ask less.
 * The rules screen, the request card and Waiting on you all draw this component, with the same words.
 *
 * Each offer leads to one act, and each act asks once before it changes the rule:
 * - `stop` drops the rule, through the stop confirm, which counts what goes ahead now.
 * - `sample` changes the rule to the setting the server offers.
 * - `allow_tool` sets the tool to Allow, for the function of the rule, or for every team on a rule for every team.
 * "Not now" declines every offer of the rule. The server offers again after 30 days.
 *
 * `requestId` is the request the person reads, so the stop confirm counts it apart. `hideAllow` is for the card of a
 * held call, whose own answer approves the call and allows the tool. `onStopped` takes the dropped rule.
 */
export function TrustOffer({ rule, requestId, hideAllow = false, onStopped, className }: { rule: OfferedRule; requestId: string | null; hideAllow?: boolean; onStopped?: (rule: Rule) => void; className?: string }) {
  const company = useCompany();
  const t = useTranslations("rules");
  const approvedInARow = useApprovedInARow();
  const take = useTakeRuleOffer(company.id);
  const allow = useAllowRuleTool(company.id);
  const decline = useDeclineRuleOffer(company.id);
  const errorMessage = useApiErrorMessage();
  const [asking, setAsking] = useState<RuleOffer["kind"] | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const offers = rule.offers.filter((offer) => !(hideAllow && offer.kind === "allow_tool"));
  if (offers.length === 0) return null;
  const sample = offers.find((offer) => offer.kind === "sample");
  const allowTool = offers.find((offer) => offer.kind === "allow_tool");
  const busy = take.isPending || allow.isPending || decline.isPending;
  const keep = () => {
    setAsking(null);
    // Focus goes back to the button that asked, so a keyboard user does not land at the top of the page.
    requestAnimationFrame(() => opener.current?.focus());
  };
  const ask = (kind: RuleOffer["kind"]) => (event: React.MouseEvent<HTMLButtonElement>) => {
    opener.current = event.currentTarget;
    setAsking(kind);
  };

  return (
    <div data-testid="rule-offer" className={cn("flex flex-col gap-2 rounded-md border border-primary/20 bg-primary/5 px-3 py-2", className)}>
      <p className="text-[12.5px] font-medium text-foreground">
        {approvedInARow(rule.cleanInARow)} {t("offer.lead")}
      </p>
      {asking === "stop" ? (
        <StopAskingConfirm
          companyId={company.id}
          ruleId={rule.id}
          requestId={requestId}
          onStopped={(stopped) => {
            setAsking(null);
            onStopped?.(stopped);
          }}
          onKeep={keep}
        />
      ) : asking === "sample" && sample?.kind === "sample" && sample.setting.sampleOneIn !== undefined ? (
        <AskOnce
          question={t("offer.askSample", { count: sample.setting.sampleOneIn, rest: sample.setting.sampleOneIn - 1 })}
          act={t("offer.sample", { count: sample.setting.sampleOneIn })}
          keep={t("offer.keepAsIs")}
          pending={take.isPending}
          onAct={() => take.mutate({ ruleId: rule.id, setting: sample.setting }, { onSettled: () => setAsking(null) })}
          onKeep={keep}
        />
      ) : asking === "allow_tool" && allowTool?.kind === "allow_tool" ? (
        <AskOnce
          question={t(rule.businessFunctionId === null ? "offer.askAllowEveryTeam" : "offer.askAllow", { rule: allowTool.text })}
          act={t("offer.allowAct")}
          keep={t("offer.keepAsIs")}
          pending={allow.isPending}
          onAct={() => allow.mutate(rule.id, { onSettled: () => setAsking(null) })}
          onKeep={keep}
        />
      ) : (
        <div className="flex flex-wrap gap-2">
          {offers.some((offer) => offer.kind === "stop") ? (
            <Button size="sm" disabled={busy} onClick={ask("stop")}>
              {t("stopAsking")}
            </Button>
          ) : null}
          {sample?.kind === "sample" && sample.setting.sampleOneIn !== undefined ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={ask("sample")}>
              {t("offer.sample", { count: sample.setting.sampleOneIn })}
            </Button>
          ) : null}
          {allowTool ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={ask("allow_tool")}>
              {t("offer.allowTool")}
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => decline.mutate(rule.id)}>
            {t("offer.no")}
          </Button>
        </div>
      )}
      {allow.error ? (
        <p role="alert" className="text-[12px] text-danger-text">
          {errorMessage(allow.error)}
        </p>
      ) : null}
    </div>
  );
}
