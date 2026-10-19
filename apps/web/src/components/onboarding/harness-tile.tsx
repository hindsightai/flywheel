"use client";

import { useTranslations } from "next-intl";
import type { DetectedHarness, DetectedHarnessStatus } from "@hindsight-os/shared";
import { Badge, cn, type BadgeProps } from "@hindsight-os/ui";

const TONE: Record<DetectedHarnessStatus, BadgeProps["variant"]> = { ready: "success", needs_login: "warning", missing: "neutral", unknown: "neutral" };

/**
 * One radio per harness. The whole card is the control, so the status, the account, and (when it is not installed) the
 * install command are part of its accessible name — there is nothing interactive inside it to reach past.
 */
export function HarnessTile({ harness, selected, onSelect }: { harness: DetectedHarness; selected: boolean; onSelect: () => void }) {
  const t = useTranslations("onboarding.connect");
  return (
    <button
      type="button"
      role="radio"
      data-kind={harness.kind}
      aria-checked={selected}
      onClick={onSelect}
      className={cn(
        "flex w-full flex-col items-start gap-1.5 rounded-[16px] border bg-card p-[21px] text-left transition-colors",
        selected ? "border-primary ring-1 ring-primary" : "border-border hover:border-foreground/30",
      )}
    >
      <div className="flex w-full items-center justify-between gap-3">
        <span className="text-[16px] font-semibold tracking-tight">{harness.label}</span>
        <Badge variant={TONE[harness.status]} dot>
          {t(`status.${harness.status}`)}
        </Badge>
      </div>
      {harness.account ? <span className="text-[13px] leading-[19px] text-muted-foreground">{harness.account}</span> : null}
      {/* Raw, not formatted: each CLI prints its version its own way ("2.1.269 (Claude Code)", "codex-cli 0.145.0") and a "v" prefix reads wrong on half of them. */}
      {harness.version ? <span className="font-mono text-[11px] text-muted-foreground">{harness.version}</span> : null}
      {harness.detail ? <span className="text-[13px] leading-[19px] text-muted-foreground">{harness.detail}</span> : null}
      {/* Detection states the fact and names no place to go; the next step belongs to whoever reads it, and here there
          is no agent to send anyone to — the walk carries on and the first run is what finds out. */}
      {harness.detailCode === "probe_timeout" ? <span className="text-[13px] leading-[19px] text-muted-foreground">{t("probeTimeoutNext")}</span> : null}
      {harness.status === "missing" && harness.install ? (
        <span className="flex flex-col gap-1.5">
          <span className="text-[13px] leading-[19px] text-muted-foreground">{t("install")}</span>
          <span className="break-all rounded-md bg-muted px-3 py-2 font-mono text-[12px]">{harness.install}</span>
        </span>
      ) : null}
    </button>
  );
}
