"use client";

import { useTranslations } from "next-intl";
import { cn } from "@hindsight-os/ui";

export const STEPS = ["organization", "connect", "review"] as const;
export type Step = (typeof STEPS)[number];

/** Three dots; the count is announced, not drawn. Completed dots are buttons back to that step. */
export function Stepper({ step, onJump }: { step: Step; onJump: (step: Step) => void }) {
  const t = useTranslations("onboarding");
  const index = STEPS.indexOf(step);
  return (
    <div className="mb-10 flex items-center justify-center gap-2" role="group" aria-label={t("stepOf", { n: index + 1 })}>
      {STEPS.map((s, i) => (
        <button
          key={s}
          type="button"
          aria-label={t(`steps.${s}`)}
          aria-current={i === index ? "step" : undefined}
          disabled={i >= index}
          onClick={() => i < index && onJump(s)}
          className={cn("size-1.5 rounded-full transition-colors", i <= index ? "bg-foreground" : "bg-border", i < index ? "cursor-pointer" : "cursor-default")}
        />
      ))}
      <span className="sr-only">{t("stepOf", { n: index + 1 })}</span>
    </div>
  );
}
