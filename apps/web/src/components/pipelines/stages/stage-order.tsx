"use client";

import { useState } from "react";
import { ArrowDown, Plus, Undo2, UserCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Pipeline, PipelineStage } from "@hindsight-os/shared";
import { Button, Card, Identity, Input, Label, cn } from "@hindsight-os/ui";
import { useCompany } from "@/components/company-context";
import { useAddStage } from "@/lib/api/pipelines";
import { StageTransitions } from "./stage-transitions";

/** What the order shows as open: the id of a stage, or the approval before the last stage. */
export const APPROVAL = "approval";

const slugOf = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);

/**
 * The stages in order, 1 button per stage. A button opens its stage. With `hasApproval`, the approval of the person
 * is in the order before each stage where work can finish. `skillNames` gives the name of a skill by its id.
 * The open stage has a mark only at 700 pixels and wider. A narrow screen shows the order alone.
 */
export function StageOrder({
  pipeline,
  shown,
  hasApproval,
  skillNames,
  onSelect,
  className,
}: {
  pipeline: Pipeline;
  shown: string | null;
  hasApproval: boolean;
  skillNames: ReadonlyMap<string, string>;
  onSelect: (id: string) => void;
  className?: string | undefined;
}) {
  const t = useTranslations("pipelines");
  return (
    <Card className={cn("flex flex-col gap-3 p-4", className)}>
      <h2 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t("order.title")}</h2>
      {pipeline.stages.length === 0 ? <p className="text-[13px] leading-[19px] text-muted-foreground">{t("order.empty")}</p> : null}
      <ol className="flex flex-col">
        {pipeline.stages.map((stage, at) => (
          <li key={stage.id} className="flex flex-col">
            {at > 0 ? <Arrow /> : null}
            {hasApproval && stage.isTerminal && at > 0 ? (
              <>
                <button
                  type="button"
                  aria-current={shown === APPROVAL ? "true" : undefined}
                  onClick={() => onSelect(APPROVAL)}
                  className={cn(
                    "flex h-[34px] w-full items-center justify-center gap-1.5 rounded-[10px] border border-dashed border-warning/40 bg-warning/10 text-[12px] font-medium text-warning-text transition-colors hover:bg-warning/15",
                    shown === APPROVAL && "@[700px]:border-solid @[700px]:ring-1 @[700px]:ring-warning/40",
                  )}
                >
                  <UserCheck className="size-3.5" aria-hidden />
                  {t("order.approval")}
                </button>
                <Arrow />
              </>
            ) : null}
            <StageButton stage={stage} on={shown === stage.id} skillName={stage.skillId ? (skillNames.get(stage.skillId) ?? null) : null} onSelect={() => onSelect(stage.id)} />
          </li>
        ))}
      </ol>
      <p className="flex gap-2 border-t border-border pt-3 text-[12px] leading-[17px] text-muted-foreground">
        <Undo2 className="mt-px size-3.5 shrink-0" aria-hidden />
        {t("order.sendBack")}
      </p>
      <AddStage pipeline={pipeline} />
      {pipeline.stages.length > 1 ? <StageTransitions pipeline={pipeline} /> : null}
    </Card>
  );
}

function Arrow() {
  return (
    <span className="flex h-[22px] items-center justify-center text-muted-foreground" aria-hidden>
      <ArrowDown className="size-3.5" />
    </span>
  );
}

function StageButton({ stage, on, skillName, onSelect }: { stage: PipelineStage; on: boolean; skillName: string | null; onSelect: () => void }) {
  const t = useTranslations("pipelines");
  return (
    <button
      type="button"
      aria-current={on ? "true" : undefined}
      onClick={onSelect}
      className={cn(
        "flex min-h-[58px] w-full flex-col justify-center gap-0.5 rounded-[10px] border border-border bg-card px-3 py-2 text-left transition-colors hover:bg-muted",
        on && "@[700px]:border-primary @[700px]:bg-primary/[0.07] @[700px]:ring-1 @[700px]:ring-primary @[700px]:hover:bg-primary/[0.07]",
      )}
    >
      <span className="flex items-center justify-between gap-2">
        <span className="min-w-0 break-words text-[13px] font-semibold text-foreground">{stage.name}</span>
        {stage.ownerAgentId && stage.ownerAgentName ? (
          <span className="flex min-w-0 shrink-0 items-center gap-1.5 text-[12px] text-muted-foreground">
            <Identity id={stage.ownerAgentId} name={stage.ownerAgentName} size="xs" aria-hidden />
            <span className="max-w-[110px] truncate">{stage.ownerAgentName}</span>
          </span>
        ) : (
          <span className="shrink-0 text-[12px] text-warning-text">{t("order.noOwner")}</span>
        )}
      </span>
      <span className={cn("truncate text-[12px]", skillName ? "font-mono text-muted-foreground" : "text-warning-text")}>{skillName ?? t("order.noSkill")}</span>
    </button>
  );
}

/** A new stage goes to the end of the order, with no owner and no skill. */
function AddStage({ pipeline }: { pipeline: Pipeline }) {
  const company = useCompany();
  const t = useTranslations("pipelines");
  const add = useAddStage(company.id);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const close = () => {
    setOpen(false);
    setName("");
  };
  if (!open) {
    return (
      <Button variant="outline" size="sm" className="w-fit" onClick={() => setOpen(true)}>
        <Plus aria-hidden />
        {t("order.addStage")}
      </Button>
    );
  }
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        add.mutate(
          { pipelineId: pipeline.id, input: { key: slugOf(name), name: name.trim(), description: "", position: pipeline.stages.length, ownerAgentId: null, isTerminal: false, slaMinutes: null } },
          { onSuccess: close },
        );
      }}
    >
      <Label htmlFor="new-stage-name">{t("order.stageName")}</Label>
      <Input id="new-stage-name" autoFocus value={name} onChange={(event) => setName(event.target.value)} maxLength={120} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={!slugOf(name) || add.isPending}>
          {t("order.add")}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={close}>
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}
