"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger, Badge, Button, buttonVariants, cn } from "@hindsight-os/ui";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { ErrorState } from "@/components/error-state";
import { functionHref, teamHref } from "@/components/nav-items";
import { CardSkeleton } from "@/components/page-skeleton";
import { useDeletePipeline, usePipeline, usePipelineHealth } from "@/lib/api/pipelines";
import { useRules } from "@/lib/api/rules";
import { useSkills } from "@/lib/api/skills";
import { useBusinessFunctions, useTeams } from "@/lib/api/teams";
import { ApprovalSection } from "./approval-section";
import { APPROVAL, StageOrder } from "./stage-order";
import { StageSection } from "./stage-section";

/**
 * The stages of a function. The order is on the left, and 1 stage in full is on the right. The page reads the
 * history of a stage only when it shows that stage.
 *
 * Under 700 pixels the order is the first screen and a stage is the second screen. `selected` is null until the
 * person opens a stage. A wide screen then shows the first stage. A link with `?stage=<id>` opens the page on that stage.
 */
export function StagesPage({ pipelineId }: { pipelineId: string }) {
  const company = useCompany();
  const t = useTranslations("pipelines");
  const pipeline = usePipeline(company.id, pipelineId);
  const health = usePipelineHealth(company.id, pipelineId);
  const remove = useDeletePipeline(company.id);
  const fn = useBusinessFunctions(company.id).data?.items.find((item) => item.pipelineId === pipelineId);
  const team = useTeams(company.id).data?.items.find((item) => item.id === fn?.teamId);
  const rules = useRules(company.id, fn?.id ?? null, fn !== undefined);
  const skills = useSkills(company.id);
  const [selected, setSelected] = useState<string | null>(useSearchParams()?.get("stage") ?? null);

  if (pipeline.isError) return <ErrorState error={pipeline.error} onRetry={() => void pipeline.refetch()} />;
  if (pipeline.isPending || !pipeline.data) return <CardSkeleton />;
  const current = pipeline.data;

  // Hindsight OS stops work before a stage where work can finish, for each active rule that holds the send out.
  const holding = (rules.data?.items ?? []).filter((rule) => rule.status === "active" && rule.retiredAt === null && rule.effect === "hold" && rule.act === "send_out_deliverable");
  const lastStage = current.stages.findLast((stage, at) => stage.isTerminal && at > 0);
  const hasApproval = holding.length > 0 && lastStage !== undefined;
  const stage = current.stages.find((entry) => entry.id === selected) ?? current.stages[0];
  const shown = selected === APPROVAL && hasApproval ? APPROVAL : (stage?.id ?? null);
  const rulesHref = team ? teamHref(company.slug, team.slug, "settings/rules") : null;
  const skillNames = new Map((skills.data?.items ?? []).map((skill) => [skill.id, skill.name]));

  return (
    <PageContainer>
      <PageHeader
        title={fn?.name ?? current.name}
        titleHref={fn ? functionHref(company.slug, fn.slug) : `/c/${company.slug}`}
        crumbs={[{ label: t("stages") }]}
        titleIsHeading={false}
      />
      <div className="flex flex-col gap-1.5">
        <h1 className="text-[20px] font-semibold leading-[26px] tracking-tight text-foreground">{t("stages")}</h1>
        <p className="max-w-[70ch] text-[13px] leading-[19px] text-muted-foreground">{t("intro")}</p>
        <div className="mt-1 flex flex-wrap items-center gap-3">
          <span className="font-mono text-[11px] text-muted-foreground">{current.key}</span>
          <Badge variant={current.enabled ? "success" : "neutral"}>{current.enabled ? t("enabled") : t("disabled")}</Badge>
          <span className="flex-1" />
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="outline" size="sm" disabled={remove.isPending}>
                {t("remove")}
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{t("removeTitle", { name: current.name })}</AlertDialogTitle>
                <AlertDialogDescription>{t("removeDescription")}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
                <AlertDialogAction className={buttonVariants({ variant: "destructive" })} onClick={() => remove.mutate(pipelineId, { onSuccess: () => toast.success(t("removed")) })}>
                  {t("remove")}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </div>
      <div className="@container">
        <div className="grid grid-cols-1 items-start gap-4 @[700px]:grid-cols-[292px_minmax(0,1fr)]">
          <StageOrder pipeline={current} shown={shown} hasApproval={hasApproval} skillNames={skillNames} onSelect={setSelected} className={cn(selected !== null && "hidden @[700px]:flex")} />
          <div className={cn("min-w-0 flex-col gap-3", selected === null ? "hidden @[700px]:flex" : "flex")}>
            <button type="button" onClick={() => setSelected(null)} className="inline-flex w-fit items-center gap-1 text-[13px] font-medium text-muted-foreground hover:text-foreground @[700px]:hidden">
              <ChevronLeft className="size-3.5" aria-hidden />
              {t("stage.back")}
            </button>
            {shown === APPROVAL && lastStage ? (
              <ApprovalSection rules={holding} lastStage={lastStage.name} rulesHref={rulesHref} />
            ) : stage ? (
              <StageSection key={stage.id} pipeline={current} stage={stage} health={health.data?.stages.find((entry) => entry.stageId === stage.id)} teamId={fn?.teamId ?? null} rulesHref={rulesHref} />
            ) : null}
          </div>
        </div>
      </div>
    </PageContainer>
  );
}
