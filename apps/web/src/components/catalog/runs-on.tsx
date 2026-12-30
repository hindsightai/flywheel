"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { harnessesForAssignment, hasDiscoveredModels, type DetectedHarness, type DetectedHarnessKind, type DetectedHarnessStatus } from "@hindsightai/shared";
import { Button, Input, cn } from "@hindsightai/ui";
import { useHarnesses } from "@/lib/api/harnesses";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { ModelSource, RefreshHarness } from "@/components/harness/discovery";
import { HarnessTile } from "@/components/harness/harness-tile";
import { ClaudeSignIn } from "@/components/harness/claude-sign-in";
import { ApiKeyForm } from "@/components/harness/api-key-form";

/**
 * The coding agents a team can be run on.
 *
 * The endpoint also reports the plain command and HTTP harnesses, and coding agents nothing can run yet.
 * Neither belongs here: one is not a model, and the other is a choice the person cannot act on. The
 * instance's own recommendation is admitted too, so a test instance's harness is selectable.
 */
export const CODING_AGENTS: readonly DetectedHarnessKind[] = ["claude_local", "codex_local"];

/** The endpoint answers in registry order; this screen wants the usable ones first. */
const RANK: Record<DetectedHarnessStatus, number> = { ready: 0, needs_login: 1, unknown: 2, missing: 3 };

export interface RunsOnChoice {
  kind: DetectedHarnessKind;
  /** The model every agent on the team runs. Null keeps the model the solution gives each role. */
  model: string | null;
}

/**
 * The model or models the team will run, in words, for the "Runs on" line.
 *
 * A model the person picked runs for everyone. With none picked, each role runs its own model, unless the harness
 * has none of them; then every role runs the harness default.
 */
export function modelsInUse(current: DetectedHarness | undefined, value: RunsOnChoice | null, roleModels: readonly string[]): string {
  if (value?.model) return value.model;
  const known = current?.models.map((model) => model.id) ?? [];
  if (!known.length && !hasDiscoveredModels(current)) return [...new Set(roleModels)].join(", ");
  const assigned = roleModels.map(model => known.includes(model) ? model : current?.defaultModel);
  return [...new Set(assigned.filter(Boolean))].join(", ");
}

/**
 * One line that says what the team runs on, and a Change button that opens the full choice in place.
 *
 * The choice stays mounted while it is closed, so its default is taken on arrival, as before. It opens by itself
 * when the chosen harness is not ready, because the person must act before the team can run.
 */
export function RunsOnLine({ companyId, value, onChange, roleModels = [] }: { companyId: string; value: RunsOnChoice | null; onChange: (next: RunsOnChoice) => void; roleModels?: readonly string[] }) {
  const t = useTranslations("catalog.runsOn");
  const tc = useTranslations("onboarding.connect");
  const harnesses = useHarnesses(companyId || null);
  const [open, setOpen] = useState<boolean | null>(null);
  const current = harnessesForAssignment(harnesses.data?.items ?? []).find(item => item.kind === value?.kind);
  const notReady = harnesses.data !== undefined && (!current || current.status !== "ready");
  const shown = open ?? (notReady || !!harnesses.error);
  const models = modelsInUse(current, value, roleModels);
  const id = "runs-on-choice";

  const line = harnesses.isPending ? tc("detecting") : current ? (models ? t("line", { harness: current.label, model: models }) : t("linePlain", { harness: current.label })) : t("lineNone");

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <div className="min-w-0">
          <p className="text-base font-medium text-foreground" data-testid="runs-on-line">
            {line}
          </p>
          {current?.status === "needs_login" ? <p className="mt-1 text-sm text-muted-foreground">{t("notReady", { harness: current.label })}</p> : null}
        </div>
        <Button variant="outline" className="h-11 sm:h-9" aria-expanded={shown} aria-controls={id} onClick={() => setOpen(!shown)}>
          {shown ? t("done") : t("change")}
        </Button>
      </div>
      <div id={id} hidden={!shown}>
        <p className="mb-4 text-sm text-muted-foreground">{t("detail")}</p>
        <RunsOn companyId={companyId} value={value} onChange={onChange} roleModels={roleModels} />
      </div>
    </div>
  );
}

/**
 * What the team runs on, before anybody picks the entry.
 *
 * Two decisions, in the order a person makes them. First the default for the whole team, on the detection the
 * install already does: the tile says what is on the machine, whether it is signed in, and offers the sign-in
 * or an API key where it is not. Then the roster, where any one hire can differ.
 *
 * `onboarding/step-connect.tsx` drew the tiles and the sign-in until 28 October 2026, when the wizard was
 * removed and took them with it. They are the same components.
 */
export function RunsOn({ companyId, value, onChange, className, roleModels = [] }: { companyId: string; value: RunsOnChoice | null; onChange: (next: RunsOnChoice) => void; className?: string; roleModels?: readonly string[] }) {
  const t = useTranslations("catalog.runsOn");
  const tc = useTranslations("onboarding.connect");
  const harnesses = useHarnesses(companyId || null);
  const [keyMode, setKeyMode] = useState(false);
  const [editingCustom, setEditingCustom] = useState(false);
  const th = useTranslations("agents.harness");
  const recommended = harnesses.data?.recommended ?? null;

  const tiles = useMemo(
    () => harnessesForAssignment(harnesses.data?.items ?? []).filter((item) => item.adapter && (item.modelCheck || CODING_AGENTS.includes(item.kind) || item.kind === recommended)).sort((left, right) => RANK[left.status] - RANK[right.status]),
    [harnesses.data, recommended],
  );
  const kind = value?.kind ?? null;
  const current: DetectedHarness | undefined = tiles.find((item) => item.kind === kind);

  // Nothing to choose until the list arrives. The recommendation, else the best tile, is taken as the default.
  useEffect(() => {
    if (kind !== null || tiles.length === 0) return;
    onChange({ kind: (tiles.find((item) => item.kind === recommended) ?? tiles[0]!).kind, model: null });
  }, [kind, tiles, recommended, onChange]);

  const set = (next: Partial<RunsOnChoice>) => onChange({ kind: value?.kind ?? tiles[0]?.kind ?? "claude_local", model: value?.model ?? null, ...next });

  if (harnesses.isPending)
    return (
      <div className={cn("flex flex-col gap-3", className)}>
        <p role="status" className="text-sm text-muted-foreground">
          {tc("detecting")}
        </p>
        <CardSkeleton />
      </div>
    );
  if (harnesses.error) return <ErrorState error={harnesses.error} onRetry={() => void harnesses.refetch()} />;

  const known = current?.models.map((model) => model.id) ?? [];
  // The roles name models this harness does not have, so every one of them falls to the harness default.
  // Bundled or unknown empty lists keep role defaults. A successful empty discovery uses the CLI default.
  const noneKnown = (known.length > 0 || hasDiscoveredModels(current)) && roleModels.length > 0 && !roleModels.some((model) => known.includes(model));
  const line = value?.model ? t("appliesToEveryone") : noneKnown && current
    ? (current.defaultModel ? t("harnessRunsForAll", { harness: current.label, model: current.defaultModel }) : t("cliDefaultForAll", { harness: current.label }))
    : t("perRoleDefault");

  return (
    <div className={cn("flex flex-col gap-4", className)} data-testid="runs-on">
      {tiles.every((item) => item.status === "missing") ? <p className="text-sm text-muted-foreground">{tc("noHarness")}</p> : null}

      <div role="radiogroup" aria-label={t("harness")} className="grid gap-3 sm:grid-cols-2">
        {tiles.map((item) => (
          <HarnessTile key={item.kind} harness={item} selected={item.kind === kind} onSelect={() => { set({ kind: item.kind, model: null }); setKeyMode(false); setEditingCustom(false); }} />
        ))}
      </div>

      {/* Not ready: the way to make it ready, rather than a tile the person cannot act on. */}
      {current && current.status !== "ready" ? (
        <div className="flex flex-col gap-4 rounded-lg border border-border bg-card p-5">
          {current.status === "needs_login" && !keyMode ? (
            current.kind === "claude_local" ? (
              <ClaudeSignIn companyId={companyId} onSignedIn={() => void harnesses.refetch()} />
            ) : (
              <p className="text-sm text-muted-foreground">{tc("orTerminal", { command: `${current.binary ?? current.kind} login` })}</p>
            )
          ) : null}
          {keyMode && current.apiKeyEnv ? <ApiKeyForm companyId={companyId} envKey={current.apiKeyEnv} harnessMissing={current.status === "missing"} onSaved={() => void harnesses.refetch()} /> : null}
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" onClick={() => void harnesses.refetch()}>
              {tc("checkAgain")}
            </Button>
            {!keyMode && current.apiKeyEnv ? (
              <Button variant="ghost" onClick={() => setKeyMode(true)}>
                {tc("useApiKey")}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* The model, as a list rather than a menu: three choices with a reason each is a thing to read. */}
      {current && (current.modelCheck || current.models.length > 0) ? (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <span className="text-sm font-medium text-foreground">{t("modelFor", { name: current.label })}</span>
            <span className="text-sm text-muted-foreground">{line}</span>
          </div>
          <ModelSource harness={current} multipleWorkers={(harnesses.data?.items.filter(item => item.kind === kind && item.status !== "missing").length ?? 0) > 1} />
          {current.modelCheck?.error && companyId && <RefreshHarness companyId={companyId} harness={current} retry />}
          <div role="radiogroup" aria-label={t("model")} className="overflow-hidden rounded-lg border border-border bg-card shadow-sm">
            {current.models.map((model) => {
              const picked = !editingCustom && value?.model === model.id;
              return (
                <button
                  key={model.id}
                  type="button"
                  role="radio"
                  aria-checked={picked}
                  onClick={() => { setEditingCustom(false); set({ model: model.id }); }}
                  className={cn("flex min-h-11 w-full items-center gap-3 border-b border-border px-4 py-3 text-left transition-colors last:border-b-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring", picked ? "bg-primary/5" : "hover:bg-muted/40")}
                >
                  <span className={cn("flex size-4 shrink-0 items-center justify-center rounded-full border", picked ? "border-primary" : "border-border")} aria-hidden>
                    {picked ? <span className="size-2 rounded-full bg-primary" /> : null}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-mono text-sm text-foreground">{model.id}</span>
                    {/* The adapter's own words. Empty where nobody has written one, rather than a guess. */}
                    {model.detail ? <span className="mt-0.5 block text-xs text-muted-foreground">{model.detail}</span> : null}
                  </span>
                  {/* The harness's own default, named by its adapter rather than taken from the list's order. */}
                  {model.id === current.defaultModel ? <span className="shrink-0 text-xs text-muted-foreground">{t("harnessDefault")}</span> : null}
                </button>
              );
            })}
          </div>
          <label className="flex flex-col gap-1 text-sm">
            {th("customModel")}
            <Input aria-label={th("modelId")} maxLength={80} value={!editingCustom && known.includes(value?.model ?? "") ? "" : value?.model ?? ""} onChange={e => { setEditingCustom(true); set({ model: e.target.value || null }); }} />
          </label>
        </div>
      ) : null}
    </div>
  );
}
