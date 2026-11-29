"use client";

import { useTranslations } from "next-intl";
import type { Rule } from "@hindsight-os/shared";
import { Card } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { settingWords } from "@/components/teams/team-rules";
import { useMe } from "@/lib/api/me";
import { formatMonthDay } from "@/lib/format";
import { Section } from "./section";

/**
 * The approval of the person before a stage where work can finish. `rules` holds each active rule that stops the
 * work there. `lastStage` is the name of the stage that follows the approval.
 */
export function ApprovalSection({ rules, lastStage, rulesHref }: { rules: readonly Rule[]; lastStage: string; rulesHref: string | null }) {
  const t = useTranslations("pipelines");
  const tRules = useTranslations("rules");
  const reader = useMe().data?.user.id;
  const origin = (rule: Rule) => {
    if (rule.source === "entry" || rule.source === "guardrail") return t("approval.fromSetup");
    const date = formatMonthDay(rule.createdAt);
    if (rule.source === "proposed") return t("approval.agentProposed", { date });
    return rule.createdBy.id === reader ? t("approval.youWrote", { date }) : t("approval.personWrote", { date });
  };
  return (
    <Card className="flex min-w-0 flex-col" data-testid="stage-approval">
      <div className="border-b border-border px-4 py-4 @[700px]:px-[21px]">
        <h2 className="text-[18px] font-semibold leading-6 tracking-tight text-foreground">{t("order.approval")}</h2>
      </div>
      <Section title={t("approval.happensTitle")}>
        <p className="max-w-[68ch] text-[13px] leading-[19px] text-foreground">{t("approval.happens", { stage: lastStage })}</p>
      </Section>
      <Section
        title={t("approval.ruleTitle")}
        action={
          rulesHref ? (
            <Link href={rulesHref} className="text-[12px] font-medium text-primary underline-offset-4 hover:underline">
              {t("stage.changeRules")}
            </Link>
          ) : null
        }
      >
        <ul className="flex flex-col gap-2">
          {rules.map((rule) => (
            <li key={rule.id} className="flex flex-col gap-1.5 rounded-[10px] border border-border px-3.5 py-3">
              <blockquote className="max-w-[68ch] break-words text-[14px] leading-[21px] text-foreground">{`“${rule.text}”`}</blockquote>
              <p className="text-[12px] leading-[17px] text-muted-foreground">{[origin(rule), ...settingWords(tRules, rule.setting), t("approval.serverStops")].join(" ")}</p>
            </li>
          ))}
        </ul>
      </Section>
      <Section title={t("approval.changeTitle")}>
        <p className="max-w-[68ch] text-[13px] leading-[19px] text-foreground">{t("approval.change")}</p>
      </Section>
      <Section title={t("stage.place")}>
        <p className="max-w-[68ch] text-[13px] leading-[19px] text-foreground">{t("approval.place", { stage: lastStage })}</p>
      </Section>
    </Card>
  );
}
