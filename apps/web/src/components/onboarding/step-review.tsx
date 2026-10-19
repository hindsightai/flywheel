"use client";

import { useTranslations } from "next-intl";
import type { Company } from "@hindsight-os/shared";
import { Button, Card, CardContent } from "@hindsight-os/ui";
import type { HarnessSelection } from "./step-connect";

/** What Finish will create, and nothing to fill in: the CEO's name, charter, goal, project and first task are all defaults. */
export function StepReview({
  company,
  selection,
  pending,
  onBack,
  onFinish,
}: {
  company: Company;
  selection: HarnessSelection;
  pending: boolean;
  onBack: () => void;
  onFinish: () => void;
}) {
  const t = useTranslations("onboarding.review");
  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-col gap-1 text-center">
        <h2 className="text-[18px] font-semibold leading-[22.5px] tracking-[-0.02em]">{t("heading")}</h2>
        <p className="text-[13px] leading-[19px] text-muted-foreground">{t("hint")}</p>
      </div>
      <Card>
        <CardContent className="flex flex-col gap-4 p-[21px]">
          <Row label={t("company")} value={company.name} />
          <Row label={t("ceo")} value={t("runsOn", { harness: selection.label })} />
          <Row label={t("firstTask")} value={t("firstTaskDescription")} />
        </CardContent>
      </Card>
      <div className="flex justify-between">
        <Button variant="ghost" onClick={onBack}>
          {t("back")}
        </Button>
        <Button variant="gradient" disabled={pending} onClick={onFinish}>
          {pending ? t("finishing") : t("finish")}
        </Button>
      </div>
    </section>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:gap-4">
      <span className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground sm:w-[108px] sm:shrink-0">{label}</span>
      <span className="text-[13px] leading-[19px] text-foreground">{value}</span>
    </div>
  );
}
