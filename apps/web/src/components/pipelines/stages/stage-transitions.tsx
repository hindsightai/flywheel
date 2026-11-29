"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Pipeline, PipelineTransition } from "@hindsight-os/shared";
import { Button, Checkbox, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@hindsight-os/ui";
import { useCompany } from "@/components/company-context";
import { usePutTransitions } from "@/lib/api/pipelines";

/**
 * Which stage may follow which, as a grid of checkboxes. The question is "can this go to that", and a grid answers
 * it for each pair of stages. The save sends the whole graph at once.
 */
export function StageTransitions({ pipeline }: { pipeline: Pipeline }) {
  const company = useCompany();
  const t = useTranslations("pipelines");
  const put = usePutTransitions(company.id);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<PipelineTransition[] | null>(null);
  const edges = draft ?? pipeline.transitions;
  const allowed = (from: string, to: string) => edges.some((edge) => edge.fromStageId === from && edge.toStageId === to);
  const toggle = (from: string, to: string, on: boolean) =>
    setDraft(on ? [...edges, { fromStageId: from, toStageId: to }] : edges.filter((edge) => !(edge.fromStageId === from && edge.toStageId === to)));
  const close = () => {
    setOpen(false);
    setDraft(null);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
      <DialogTrigger asChild>
        <button type="button" className="text-left text-[12px] font-medium text-primary underline-offset-4 hover:underline">
          {t("order.transitionsLink")}
        </button>
      </DialogTrigger>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("order.transitions")}</DialogTitle>
          <DialogDescription>{t("order.transitionsHint")}</DialogDescription>
        </DialogHeader>
        <div className="overflow-x-auto">
          <table className="text-[12px]">
            <thead>
              <tr>
                <th scope="col" className="px-2 py-1 text-left font-medium text-muted-foreground">
                  {t("order.allow")}
                </th>
                {pipeline.stages.map((stage) => (
                  <th key={stage.id} scope="col" className="px-2 py-1 text-left font-medium text-muted-foreground">
                    {stage.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {pipeline.stages.map((from) => (
                <tr key={from.id}>
                  <th scope="row" className="px-2 py-1 text-left font-medium text-foreground">
                    {from.name}
                  </th>
                  {pipeline.stages.map((to) => (
                    <td key={to.id} className="px-2 py-1">
                      {from.id === to.id ? (
                        <span className="text-muted-foreground">·</span>
                      ) : (
                        <Checkbox checked={allowed(from.id, to.id)} aria-label={`${from.name} → ${to.name}`} onCheckedChange={(checked) => toggle(from.id, to.id, checked === true)} />
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={close}>
            {t("cancel")}
          </Button>
          <Button
            disabled={draft === null || put.isPending}
            onClick={() =>
              put.mutate(
                { pipelineId: pipeline.id, transitions: edges },
                {
                  onSuccess: () => {
                    close();
                    toast.success(t("order.transitionsSaved"));
                  },
                },
              )
            }
          >
            {t("save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
