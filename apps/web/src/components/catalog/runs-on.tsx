"use client";

import { Cpu } from "lucide-react";
import { useTranslations } from "next-intl";
import type { DetectedHarness, DetectedHarnessKind } from "@hindsight-os/shared";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue, cn } from "@hindsight-os/ui";
import { useHarnesses } from "@/lib/api/harnesses";

/** Radix Select items cannot hold an empty value, so "the model each role asks for" is this sentinel. */
const PER_ROLE = "per-role";

export interface RunsOnChoice {
  kind: DetectedHarnessKind;
  /** Null keeps the model the solution gives each role. A name here overrides every hire. */
  model: string | null;
}

/**
 * What the team will run on, before anybody picks the process.
 *
 * The install already detects every harness on the machine. The pick used to take the recommendation without
 * saying so, so a person who had two installed never learned there was a choice and never saw which one the
 * team got.
 *
 * The model stays per role by default. A solution that asks for opus on the producer and sonnet on the second
 * editor means it, so one model for the whole team is a choice somebody makes here, never a default. Each hire
 * can be changed afterwards on its own Harness page.
 */
export function RunsOn({ value, onChange, className }: { value: RunsOnChoice | null; onChange: (next: RunsOnChoice | null) => void; className?: string }) {
  const t = useTranslations("catalog.runsOn");
  const harnesses = useHarnesses();
  const all = harnesses.data?.items ?? [];
  // Only what can run now. A harness that is missing or signed out would hire a team that cannot work.
  const usable = all.filter((item) => item.status === "ready" && item.adapter);
  const chosen: DetectedHarness | undefined = usable.find((item) => item.kind === value?.kind) ?? usable.find((item) => item.kind === harnesses.data?.recommended) ?? usable[0];

  if (harnesses.isPending) return null;

  // Nothing on this machine can run an agent. Say so, rather than offer an empty menu.
  if (usable.length === 0) {
    const blocked = all.find((item) => item.status === "needs_login");
    return (
      <p data-testid="runs-on-none" className={cn("text-[13px] text-warning", className)}>
        {blocked ? t("needsLogin", { name: blocked.label }) : t("noneReady")}
      </p>
    );
  }

  const pick = (kind: string, model: string | null) => onChange({ kind: kind as DetectedHarnessKind, model });

  return (
    <section data-testid="runs-on" className={cn("flex flex-wrap items-end gap-3", className)}>
      <div className="flex min-w-[200px] flex-1 flex-col gap-1">
        <label htmlFor="runs-on-harness" className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          <Cpu className="size-3.5" aria-hidden />
          {t("harness")}
        </label>
        <Select value={chosen?.kind ?? ""} onValueChange={(kind) => pick(kind, null)}>
          <SelectTrigger id="runs-on-harness" aria-label={t("harness")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {usable.map((item) => (
              <SelectItem key={item.kind} value={item.kind}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {chosen?.version ? <p className="text-[12px] text-muted-foreground">{chosen.account ? t("signedIn", { version: chosen.version, account: chosen.account }) : chosen.version}</p> : null}
      </div>

      {chosen && chosen.models.length > 0 ? (
        <div className="flex min-w-[200px] flex-1 flex-col gap-1">
          <label htmlFor="runs-on-model" className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            {t("model")}
          </label>
          <Select value={value?.model ?? PER_ROLE} onValueChange={(model) => pick(chosen.kind, model === PER_ROLE ? null : model)}>
            <SelectTrigger id="runs-on-model" aria-label={t("model")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={PER_ROLE}>{t("perRole")}</SelectItem>
              {chosen.models.map((model) => (
                <SelectItem key={model} value={model}>
                  {model}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-[12px] text-muted-foreground">{value?.model ? t("oneModel") : t("perRoleDetail")}</p>
        </div>
      ) : null}
    </section>
  );
}
