"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import type { DetectedHarness, DetectedHarnessKind, DetectedHarnessStatus } from "@hindsight-os/shared";
import { Button } from "@hindsight-os/ui";
import { useHarnesses } from "@/lib/api/harnesses";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { ApiKeyForm } from "./api-key-form";
import { ClaudeSignIn } from "./claude-sign-in";
import { HarnessTile } from "./harness-tile";

export interface HarnessSelection {
  kind: DetectedHarnessKind;
  label: string;
}

/**
 * The coding agents a CEO can be run on. The endpoint also reports the plain command and HTTP harnesses, and coding
 * agents nothing can run yet; neither belongs on this screen — one is not a model, the other is a choice the operator
 * cannot act on. The instance's recommendation is admitted too, so a test instance's harness is selectable.
 */
const CODING_AGENTS: readonly DetectedHarnessKind[] = ["claude_local", "codex_local"];

/** The endpoint answers in registry order on purpose; this screen wants the usable ones first. */
const RANK: Record<DetectedHarnessStatus, number> = { ready: 0, needs_login: 1, unknown: 2, missing: 3 };

export function StepConnect({
  companyId,
  selection,
  onSelect,
  onBack,
  onContinue,
}: {
  companyId: string;
  selection: HarnessSelection | null;
  onSelect: (selection: HarnessSelection) => void;
  onBack: () => void;
  onContinue: () => void;
}) {
  const t = useTranslations("onboarding.connect");
  const harnesses = useHarnesses(companyId);
  const [kind, setKind] = useState<DetectedHarnessKind | null>(selection?.kind ?? null);
  const [keyMode, setKeyMode] = useState(false);
  const recommended = harnesses.data?.recommended ?? null;

  const tiles = useMemo(
    () =>
      (harnesses.data?.items ?? [])
        .filter((h) => h.adapter && (CODING_AGENTS.includes(h.kind) || h.kind === recommended))
        .sort((a, b) => RANK[a.status] - RANK[b.status]),
    [harnesses.data, recommended],
  );
  const current: DetectedHarness | undefined = tiles.find((h) => h.kind === kind);

  // Nothing to choose: the recommended harness, else the best tile, is selected as soon as the list arrives.
  useEffect(() => {
    if (kind !== null || tiles.length === 0) return;
    setKind((tiles.find((h) => h.kind === recommended) ?? tiles[0]!).kind);
  }, [kind, tiles, recommended]);

  useEffect(() => {
    if (current) onSelect({ kind: current.kind, label: current.label });
  }, [current, onSelect]);

  /**
   * `unknown` means the sign-in probe timed out, not that it failed, and the machine is usually signed in. Stopping the
   * walk there would strand an operator whose coding agent works — and the server caches detection for a minute, so
   * "Check again" cannot even clear it immediately. The tile says what is unknown; the first run says the rest.
   */
  const blocked = current === undefined || current.status === "missing" || current.status === "needs_login";
  const nothingInstalled = tiles.length > 0 && tiles.every((h) => h.status === "missing");

  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-col gap-1 text-center">
        <h2 className="text-[18px] font-semibold leading-[22.5px] tracking-[-0.02em]">{t("heading")}</h2>
        <p className="text-[13px] leading-[19px] text-muted-foreground">{t("hint")}</p>
      </div>
      {harnesses.isPending ? (
        <div className="flex flex-col gap-3">
          {/* A card with nothing in it and no words reads as broken, and this step is the first thing a new
              operator waits on. Detection is fast now that it no longer sends a turn to a model, but "fast" is
              not "instant" on a cold machine, and a wait with no sentence is the thing this product exists to
              remove. `role="status"` so it is announced rather than only drawn. */}
          <p role="status" className="text-center text-[13px] leading-[19px] text-muted-foreground">
            {t("detecting")}
          </p>
          <CardSkeleton />
        </div>
      ) : harnesses.error ? (
        <ErrorState error={harnesses.error} onRetry={() => void harnesses.refetch()} />
      ) : (
        <>
          {nothingInstalled ? <p className="text-[13px] leading-[19px] text-muted-foreground">{t("noHarness")}</p> : null}
          <div role="radiogroup" aria-label={t("heading")} className="grid gap-3 sm:grid-cols-2">
            {tiles.map((h) => (
              <HarnessTile
                key={h.kind}
                harness={h}
                selected={h.kind === kind}
                onSelect={() => {
                  setKind(h.kind);
                  setKeyMode(false);
                }}
              />
            ))}
          </div>
          {current && current.status !== "ready" ? (
            <div className="flex flex-col gap-4 rounded-[16px] border border-border bg-card p-[21px]">
              {current.status === "needs_login" && !keyMode ? (
                current.kind === "claude_local" ? (
                  <ClaudeSignIn companyId={companyId} onSignedIn={() => void harnesses.refetch()} />
                ) : (
                  <p className="text-[13px] leading-[19px] text-muted-foreground">{t("orTerminal", { command: `${current.binary ?? current.kind} login` })}</p>
                )
              ) : null}
              {keyMode && current.apiKeyEnv ? (
                <ApiKeyForm companyId={companyId} envKey={current.apiKeyEnv} harnessMissing={current.status === "missing"} onSaved={() => void harnesses.refetch()} />
              ) : null}
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" onClick={() => void harnesses.refetch()}>
                  {t("checkAgain")}
                </Button>
                {!keyMode && current.apiKeyEnv ? (
                  <Button variant="ghost" onClick={() => setKeyMode(true)}>
                    {t("useApiKey")}
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}
        </>
      )}
      <div className="flex justify-between">
        <Button variant="ghost" onClick={onBack}>
          {t("back")}
        </Button>
        <Button variant="gradient" disabled={blocked} onClick={onContinue}>
          {t("continue")}
        </Button>
      </div>
    </section>
  );
}
