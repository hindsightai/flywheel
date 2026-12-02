"use client";

import { Check } from "lucide-react";
import { useTranslations } from "next-intl";
import type { BusinessFunction, FunctionGettingStartedStep } from "@hindsight-os/shared";
import { cn } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";

/**
 * Part 3: the getting-started steps of a function, from the install to the team's first approved work.
 *
 * Each step shows its goal and whether it is done, in progress or not started. An open step links to its task.
 * The list shows only for an entry that declares steps, and goes away once every step is done.
 */
export function GettingStartedSteps({ fn, slug }: { fn: BusinessFunction; slug: string }) {
  const t = useTranslations("businessFunction");
  const steps = fn.gettingStarted;
  if (steps.length === 0) return null;
  const done = steps.filter((step) => step.status === "done").length;
  if (done === steps.length) return null;

  return (
    <section data-testid="getting-started" className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-[11px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">{t("gettingStarted")}</h3>
        <span className="text-[11px] tabular-nums text-muted-foreground">{t("gettingStartedCount", { done, total: steps.length })}</span>
      </div>
      <ol className="flex flex-col divide-y divide-border">
        {steps.map((step, index) => (
          <Step key={step.key} step={step} index={index} slug={slug} />
        ))}
      </ol>
    </section>
  );
}

function Step({ step, index, slug }: { step: FunctionGettingStartedStep; index: number; slug: string }) {
  const t = useTranslations("businessFunction");
  const label = step.status === "done" ? t("stepDone") : step.status === "open" ? t("stepOpen") : t("stepNotStarted");
  const href = step.taskIdentifier ? `/c/${slug}/tasks/${step.taskIdentifier}` : null;
  return (
    <li data-testid="getting-started-step" data-step={step.key} data-status={step.status} className="flex items-start gap-3 py-2 first:pt-0 last:pb-0">
      <span
        className={cn(
          "flex size-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums [&_svg]:size-3.5",
          step.status === "done" ? "bg-success/10 text-success-text" : step.status === "open" ? "bg-primary text-primary-foreground" : "border border-border text-muted-foreground",
        )}
        aria-hidden
      >
        {step.status === "done" ? <Check /> : index + 1}
      </span>
      <span className={cn("min-w-0 flex-1 break-words pt-0.5 text-[13px] leading-5", step.status === "not_started" ? "text-muted-foreground" : "text-foreground", step.status === "open" && "font-medium")}>{step.goal}</span>
      {step.status === "open" && href ? (
        <Link href={href} className="shrink-0 pt-0.5 text-[12px] leading-5 font-medium text-primary hover:underline" aria-label={t("stepOpenTask", { identifier: step.taskIdentifier ?? "" })}>
          {step.taskIdentifier}
        </Link>
      ) : null}
      <span className="shrink-0 pt-0.5 text-[11px] leading-5 text-muted-foreground">{label}</span>
    </li>
  );
}
