"use client";

import { useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Pipeline, PipelineStage, StageDefinition } from "@hindsight-os/shared";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  Button,
  Input,
  Label,
  Switch,
  buttonVariants,
} from "@hindsight-os/ui";
import { useCompany } from "@/components/company-context";
import { Disclosure } from "@/components/disclosure";
import { usePatchStage, useRemoveStage } from "@/lib/api/pipelines";

/**
 * Where a stage is in the order: its position, the stages that follow it, and the stage that a change goes back
 * to. The person moves the stage 1 place earlier or later here, and says whether work can finish in it.
 */
export function StagePlace({ pipeline, stage, inFull }: { pipeline: Pipeline; stage: PipelineStage; inFull: StageDefinition }) {
  const company = useCompany();
  const t = useTranslations("pipelines.stage");
  const patch = usePatchStage(company.id);
  const at = pipeline.stages.findIndex((entry) => entry.id === stage.id);
  const nameOf = (key: string) => pipeline.stages.find((entry) => entry.key === key)?.name ?? key;
  const next = inFull.nextStageKeys.map(nameOf);

  /** The stage changes place with its neighbor. Each stage whose position differs from its place in the new order gets that place. */
  const move = async (to: number) => {
    const order = [...pipeline.stages];
    order.splice(to, 0, ...order.splice(at, 1));
    for (const [position, entry] of order.entries()) {
      if (entry.position !== position) await patch.mutateAsync({ pipelineId: pipeline.id, stageId: entry.id, patch: { position } });
    }
  };
  // The hook shows the error of a refused move.
  const moveTo = (to: number) => void move(to).catch(() => undefined);

  return (
    <div className="flex flex-col gap-3">
      <p className="max-w-[68ch] text-[13px] leading-[19px] text-foreground">
        {[t("position", { n: at + 1, total: pipeline.stages.length }), next.length > 0 ? t("next", { stages: new Intl.ListFormat("en", { type: "disjunction" }).format(next) }) : t("last"), inFull.goesBackTo ? t("goesBackTo", { stage: nameOf(inFull.goesBackTo) }) : null]
          .filter((line) => line !== null)
          .join(" ")}
      </p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5">
        <div className="flex flex-wrap gap-1.5">
          <Button variant="outline" size="sm" disabled={at === 0 || patch.isPending} onClick={() => moveTo(at - 1)}>
            <ArrowUp aria-hidden />
            {t("moveEarlier")}
          </Button>
          <Button variant="outline" size="sm" disabled={at === pipeline.stages.length - 1 || patch.isPending} onClick={() => moveTo(at + 1)}>
            <ArrowDown aria-hidden />
            {t("moveLater")}
          </Button>
        </div>
        <label className="flex items-center gap-2 text-[13px] text-foreground">
          <Switch checked={stage.isTerminal} aria-label={t("terminal")} onCheckedChange={(checked) => patch.mutate({ pipelineId: pipeline.id, stageId: stage.id, patch: { isTerminal: checked } })} />
          {t("terminal")}
        </label>
      </div>
    </div>
  );
}

/** The settings that a person seldom changes: the name of the stage, its time limit, and the removal of the stage. */
export function StageMore({ pipelineId, stage }: { pipelineId: string; stage: PipelineStage }) {
  const company = useCompany();
  const t = useTranslations("pipelines");
  const patch = usePatchStage(company.id);
  const remove = useRemoveStage(company.id);
  const [name, setName] = useState(stage.name);
  const renamed = name.trim() !== "" && name.trim() !== stage.name;
  return (
    <div className="px-4 py-4 @[700px]:px-[21px]">
      <Disclosure label={t("stage.more")}>
        <div className="flex flex-wrap items-end gap-x-6 gap-y-3.5">
          <form
            className="flex min-w-0 flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              patch.mutate({ pipelineId, stageId: stage.id, patch: { name: name.trim() } });
            }}
          >
            <div className="flex w-[220px] max-w-full flex-col gap-1.5">
              <Label htmlFor={`name-${stage.id}`}>{t("stage.name")}</Label>
              <Input id={`name-${stage.id}`} value={name} onChange={(event) => setName(event.target.value)} maxLength={120} />
            </div>
            <Button type="submit" variant="outline" disabled={!renamed || patch.isPending}>
              {t("stage.rename")}
            </Button>
          </form>
          <div className="flex w-[160px] flex-col gap-1.5">
            <Label htmlFor={`sla-${stage.id}`}>{t("stage.sla")}</Label>
            <Input
              id={`sla-${stage.id}`}
              type="number"
              min={1}
              defaultValue={stage.slaMinutes ?? ""}
              onBlur={(event) => {
                const parsed = Number.parseInt(event.target.value, 10);
                const slaMinutes = Number.isFinite(parsed) && parsed > 0 ? parsed : null;
                if (slaMinutes !== stage.slaMinutes) patch.mutate({ pipelineId, stageId: stage.id, patch: { slaMinutes } });
              }}
            />
          </div>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="outline" className="text-danger-text" disabled={remove.isPending}>
                {t("stage.removeStage")}
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{t("stage.removeTitle", { name: stage.name })}</AlertDialogTitle>
                <AlertDialogDescription>{t("stage.removeDescription")}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
                <AlertDialogAction className={buttonVariants({ variant: "destructive" })} onClick={() => remove.mutate({ pipelineId, stageId: stage.id }, { onSuccess: () => toast.success(t("stage.stageRemoved")) })}>
                  {t("stage.removeStage")}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </Disclosure>
    </div>
  );
}
