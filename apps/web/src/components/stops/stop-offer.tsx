"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Stop, StopSetting } from "@hindsight-os/shared";
import { Button } from "@hindsight-os/ui";
import { useAnswerStopOffer } from "@/lib/api/stops";

/**
 * The offer to loosen one stop, where the person already is.
 *
 * It states the record it rests on: how many approvals carried no change in a row, and the setting it proposes.
 * Yes moves the setting. No leaves it, and the product waits before it asks again.
 *
 * The product offers and never applies. There is no job behind this and no screen that moves a setting without
 * the person. Nothing renders while the server offers nothing.
 */
export function StopOffer({ companyId, stop }: { companyId: string; stop: Stop }) {
  const t = useTranslations("stops");
  const answer = useAnswerStopOffer(companyId, stop.businessFunctionId);
  const offered = stop.offer;
  if (offered === null) return null;

  /** The setting inside a sentence, so a sample reads as the number a person set rather than as a name. */
  const words = (setting: StopSetting) => (setting === "a_sample" ? t("lowerOneIn", { count: stop.sampleOneIn }) : t(`lowerWord.${setting}`));
  const say = (moved: Stop, accepted: boolean) => toast.success(t(accepted ? "offerAccepted" : "offerDeclined", { act: moved.act, setting: words(moved.setting) }));

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-muted/40 px-3 py-2" data-testid={`stop-offer-${stop.actKey}`}>
      <p className="min-w-0 flex-1 text-[13px] text-foreground">{t("offer", { clean: stop.cleanInARow, act: stop.act, setting: words(offered) })}</p>
      <Button size="sm" disabled={answer.isPending} onClick={() => answer.mutate({ actKey: stop.actKey, answer: "yes" }, { onSuccess: (moved) => say(moved, true) })}>
        {t("offerYes")}
      </Button>
      <Button size="sm" variant="outline" disabled={answer.isPending} onClick={() => answer.mutate({ actKey: stop.actKey, answer: "no" }, { onSuccess: (kept) => say(kept, false) })}>
        {t("offerNo")}
      </Button>
    </div>
  );
}
