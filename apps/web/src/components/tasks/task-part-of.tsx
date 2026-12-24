"use client";

import { ArrowRight } from "lucide-react";
import { useTranslations } from "next-intl";
import type { TaskDetail, WorkProductDetail } from "@hindsightai/shared";
import { Link } from "@/i18n/navigation";
import { useWorkProduct } from "@/lib/api/work-products";
import { ContextPaneSection, PropertyRow } from "@/components/context-pane";
import { whatDoneDoes, type DoneEffect } from "@/components/teams/work-board";
import { TypeChip, workProductPath } from "@/components/work-products/part-of-chip";

type Translate = ReturnType<typeof useTranslations<"task.partOf">>;

/** The sentence that says what this task's done does to its work product. Null when it does nothing. */
export function doneSentence(t: Translate, effect: DoneEffect, typeLabel: string): string | null {
  const type = typeLabel.toLowerCase();
  if (effect.kind === "moves") return t("doneMoves", { type, stage: effect.stage.name });
  if (effect.kind === "sendsOut") return t("doneSendsOut", { type });
  if (effect.kind === "closes") return t("doneCloses", { type });
  if (effect.kind === "ownerChooses") return t("doneOwnerChooses");
  if (effect.kind === "waitsForOthers") return t("doneWaits", { count: effect.count });
  return null;
}

/** The short value of the "Done moves it to" row. */
function doneValue(t: Translate, effect: DoneEffect): string {
  if (effect.kind === "moves") return effect.stage.name;
  if (effect.kind === "sendsOut") return t("valueSendsOut", { stage: effect.stage.name });
  if (effect.kind === "closes") return t("valueCloses", { stage: effect.stage.name });
  if (effect.kind === "ownerChooses") return t("valueOwnerChooses");
  if (effect.kind === "waitsForOthers") return t("valueWaits", { count: effect.count });
  return t("valueNothing");
}

/** The work product of a task, read once for the card and the rail. React Query gives both one request. */
function useTaskWorkProduct(companyId: string, task: TaskDetail): WorkProductDetail | null {
  const detail = useWorkProduct(companyId, task.workProductId ?? "");
  return task.workProductId ? (detail.data ?? null) : null;
}

/**
 * The mock's "Part of" card, under the task's title. Spec 2026-11-03, section 4.
 *
 * It names the work product, the stage it is in, its tasks done of its tasks, and what this task's done does to it.
 * Until the work product arrives the card shows what the task read carries: the type and the title.
 */
export function PartOfCard({ task, companyId, slug }: { task: TaskDetail; companyId: string; slug: string }) {
  const t = useTranslations("task.partOf");
  const detail = useTaskWorkProduct(companyId, task);
  const workProduct = task.workProduct;
  if (task.results?.length) return (
    <ul className="divide-y divide-border text-sm">
      {task.results.map(result => <li key={result.id}>
        <Link className="block py-2 text-info-text hover:underline" href={workProductPath(slug, result.id)}>{result.title}</Link>
      </li>)}
    </ul>
  );
  if (!workProduct) return null;
  const stageName = detail?.stage?.name ?? workProduct.stageName;
  const effect = detail ? whatDoneDoes(detail, task.id) : null;
  const done = effect ? doneSentence(t, effect, workProduct.typeLabel) : null;
  const facts = [
    stageName ? t("inStage", { stage: stageName }) : null,
    detail ? t("tasksDone", { done: detail.tasks.done, total: detail.tasks.total }) : null,
    done,
  ].filter((part): part is string => part !== null);
  return (
    <Link
      href={workProductPath(slug, workProduct.id)}
      data-testid="task-part-of"
      className="flex items-start gap-3 rounded-lg border border-border bg-card px-3.5 py-3 transition-colors hover:border-foreground/30"
    >
      <TypeChip label={workProduct.typeLabel} className="mt-0.5" />
      <span className="min-w-0 flex-1">
        <span className="block text-[11px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">{t("label")}</span>
        <span className="block truncate text-[13.5px] font-medium text-foreground">{workProduct.title}</span>
        {facts.length > 0 ? (
          <span data-testid="task-part-of-line" className="block text-[12.5px] text-muted-foreground">
            {facts.join(" · ")}
          </span>
        ) : null}
      </span>
      <span className="flex shrink-0 items-center gap-1 text-[12px] font-medium text-primary">
        {t("open")}
        <ArrowRight className="size-3.5" aria-hidden />
      </span>
    </Link>
  );
}

/** The PART OF block of the properties panel: the work product, the stage this task serves, and where done moves it. */
export function PartOfSection({ task, companyId, slug }: { task: TaskDetail; companyId: string; slug: string }) {
  const t = useTranslations("task.partOf");
  const detail = useTaskWorkProduct(companyId, task);
  const workProduct = task.workProduct;
  if (!workProduct) return null;
  const served = task.workProductStageId ? (detail?.stages.find((stage) => stage.id === task.workProductStageId)?.name ?? null) : null;
  const effect = detail ? whatDoneDoes(detail, task.id) : null;
  return (
    <ContextPaneSection title={t("section")}>
      <PropertyRow label={t("workProduct")}>
        <Link href={workProductPath(slug, workProduct.id)} className="truncate text-primary hover:underline" title={workProduct.title}>
          {workProduct.title}
        </Link>
      </PropertyRow>
      <PropertyRow label={t("stageServed")}>
        <span data-testid="task-stage-served">{served ?? t("noStage")}</span>
      </PropertyRow>
      {effect ? (
        <PropertyRow label={t("doneMovesTo")}>
          <span data-testid="task-done-moves">{doneValue(t, effect)}</span>
        </PropertyRow>
      ) : null}
    </ContextPaneSection>
  );
}
