"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Pipeline, PipelineTransition } from "@hindsight-os/shared";
import { Badge, Button, Card, CardContent, Checkbox, Input, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Switch } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { useAddStage, useDeletePipeline, usePatchStage, usePipeline, usePipelineHealth, usePutTransitions, useRemoveStage } from "@/lib/api/cases";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { Disclosure } from "@/components/disclosure";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { formatDateTime } from "@/lib/format";

const NOBODY = "nobody";

const slugOf = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);

/**
 * A pipeline's settings: its stages, what each does when a case arrives, and the graph of legal moves.
 *
 * The graph is a grid of checkboxes rather than a list of edges, because the question somebody has is "can
 * this go to that", and a grid answers it for every pair at once.
 */
export function PipelineSettingsPage({ pipelineId }: { pipelineId: string }) {
  const company = useCompany();
  const t = useTranslations("pipelines");
  const pipeline = usePipeline(company.id, pipelineId);
  const health = usePipelineHealth(company.id, pipelineId);
  const remove = useDeletePipeline(company.id);

  if (pipeline.isError) return <ErrorState error={pipeline.error} onRetry={() => void pipeline.refetch()} />;
  if (pipeline.isPending || !pipeline.data) return <CardSkeleton />;
  const current = pipeline.data;

  return (
    <PageContainer>
      <PageHeader
        title={current.name}
        description={current.description || undefined}
        actions={
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" asChild>
              <Link href={`/c/${company.slug}/pipelines`}>{t("back")}</Link>
            </Button>
            <Button variant="outline" size="sm" disabled={remove.isPending} onClick={() => remove.mutate(pipelineId, { onSuccess: () => toast.success(t("removed")) })}>
              {t("remove")}
            </Button>
          </div>
        }
      />

      <div className="flex flex-wrap items-center gap-3">
        <span className="font-mono text-[11px] text-muted-foreground">{current.key}</span>
        <Badge variant={current.enabled ? "success" : "neutral"}>{current.enabled ? t("enabled") : t("disabled")}</Badge>
      </div>

      {/* How it is doing, per stage: what the page is opened for when something feels stuck. */}
      <Card>
        <CardContent className="flex flex-col gap-2 p-[21px]">
          <h2 className="text-[15px] font-medium text-foreground">{t("health")}</h2>
          <ul className="flex flex-col gap-1">
            {(health.data?.stages ?? []).map((stage) => (
              <li key={stage.stageId} className="flex flex-wrap items-center gap-3 text-[12px]" data-testid={`health-${stage.stageId}`}>
                <span className="text-foreground">{stage.stageName}</span>
                <Badge variant="neutral">{t("open", { count: stage.openCount })}</Badge>
                <span className={stage.overdueCount > 0 ? "text-warning" : "text-muted-foreground"}>{t("overdue", { count: stage.overdueCount })}</span>
                <span className={stage.blockedCount > 0 ? "text-warning" : "text-muted-foreground"}>{t("blocked", { count: stage.blockedCount })}</span>
                {stage.oldestEnteredAt ? <span className="text-muted-foreground">{t("oldest", { when: formatDateTime(stage.oldestEnteredAt) })}</span> : null}
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      <Stages pipeline={current} />
      <Transitions pipeline={current} />
    </PageContainer>
  );
}

function Stages({ pipeline }: { pipeline: Pipeline }) {
  const company = useCompany();
  const t = useTranslations("pipelines");
  const agents = useAgents(company.id);
  const add = useAddStage(company.id);
  const patch = usePatchStage(company.id);
  const remove = useRemoveStage(company.id);
  const [name, setName] = useState("");

  return (
    <Card>
      <CardContent className="flex flex-col gap-4 p-[21px]">
        <h2 className="text-[15px] font-medium text-foreground">{t("stages")}</h2>
        <ul className="flex flex-col gap-3">
          {pipeline.stages.map((stage) => (
            <li key={stage.id} className="flex flex-col gap-2 border-b border-border/40 pb-3 last:border-b-0" data-testid={`stage-${stage.id}`}>
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-[13px] font-medium text-foreground">{stage.name}</span>
                <span className="font-mono text-[11px] text-muted-foreground">{stage.key}</span>
                <Badge variant="neutral">{t("open", { count: stage.openCount })}</Badge>
                <div className="flex-1" />
                <Button variant="outline" size="sm" disabled={remove.isPending} onClick={() => remove.mutate({ pipelineId: pipeline.id, stageId: stage.id }, { onSuccess: () => toast.success(t("stageRemoved")) })}>
                  {t("removeStage")}
                </Button>
              </div>
              <div className="flex flex-wrap items-end gap-3">
                <div className="flex min-w-[170px] flex-col gap-1.5">
                  <Label htmlFor={`owner-${stage.id}`}>{t("owner")}</Label>
                  <Select
                    value={stage.ownerAgentId ?? NOBODY}
                    onValueChange={(value) => patch.mutate({ pipelineId: pipeline.id, stageId: stage.id, patch: { ownerAgentId: value === NOBODY ? null : value } })}
                  >
                    <SelectTrigger id={`owner-${stage.id}`} aria-label={t("owner")}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NOBODY}>{t("nobody")}</SelectItem>
                      {(agents.data ?? []).map((agent) => (
                        <SelectItem key={agent.id} value={agent.id}>
                          {agent.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex w-[140px] flex-col gap-1.5">
                  <Label htmlFor={`sla-${stage.id}`}>{t("sla")}</Label>
                  <Input
                    id={`sla-${stage.id}`}
                    type="number"
                    min={1}
                    defaultValue={stage.slaMinutes ?? ""}
                    onBlur={(event) => {
                      const parsed = Number.parseInt(event.target.value, 10);
                      patch.mutate({ pipelineId: pipeline.id, stageId: stage.id, patch: { slaMinutes: Number.isFinite(parsed) && parsed > 0 ? parsed : null } });
                    }}
                  />
                </div>
                <label className="flex items-center gap-2 pb-2 text-[12px] text-foreground">
                  <Switch checked={stage.isTerminal} aria-label={t("terminal")} onCheckedChange={(checked) => patch.mutate({ pipelineId: pipeline.id, stageId: stage.id, patch: { isTerminal: checked } })} />
                  {t("terminal")}
                </label>
              </div>
              <StageAutomationControls pipelineId={pipeline.id} stageId={stage.id} automation={stage.automation} />
            </li>
          ))}
        </ul>

        <Disclosure label={t("addStage")}>
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex min-w-[200px] flex-1 flex-col gap-1.5">
              <Label htmlFor="new-stage-name">{t("stageName")}</Label>
              <Input id="new-stage-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={120} />
            </div>
            <Button
              variant="outline"
              disabled={!name.trim() || add.isPending}
              onClick={() =>
                add.mutate(
                  {
                    pipelineId: pipeline.id,
                    input: { key: slugOf(name), name: name.trim(), description: "", position: pipeline.stages.length, ownerAgentId: null, automation: { kind: "none" }, isTerminal: false, slaMinutes: null },
                  },
                  { onSuccess: () => setName("") },
                )
              }
            >
              {t("addStage")}
            </Button>
          </div>
        </Disclosure>
      </CardContent>
    </Card>
  );
}

function StageAutomationControls({ pipelineId, stageId, automation }: { pipelineId: string; stageId: string; automation: Pipeline["stages"][number]["automation"] }) {
  const company = useCompany();
  const t = useTranslations("pipelines");
  const patch = usePatchStage(company.id);
  const [title, setTitle] = useState(automation.kind === "create_task" ? automation.taskTitle : "");
  const [instructions, setInstructions] = useState(automation.kind === "create_task" ? automation.instructions : "");
  const makesTask = automation.kind === "create_task";

  return (
    <div className="flex flex-col gap-2">
      <label className="flex items-center gap-2 text-[12px] text-foreground">
        <Checkbox
          checked={makesTask}
          aria-label={t("automationTask")}
          onCheckedChange={(checked) =>
            patch.mutate({
              pipelineId,
              stageId,
              patch: { automation: checked === true ? { kind: "create_task", taskTitle: title.trim() || "Work {case}", instructions, assignTo: "stage_owner" } : { kind: "none" } },
            })
          }
        />
        {makesTask ? t("automationTask") : t("automationNone")}
      </label>
      {makesTask ? (
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex min-w-[180px] flex-col gap-1.5">
            <Label htmlFor={`automation-title-${stageId}`}>{t("automationTitle")}</Label>
            <Input id={`automation-title-${stageId}`} value={title} onChange={(event) => setTitle(event.target.value)} maxLength={200} />
            <p className="text-[12px] text-muted-foreground">{t("automationTitleHint")}</p>
          </div>
          <div className="flex min-w-[200px] flex-1 flex-col gap-1.5">
            <Label htmlFor={`automation-instructions-${stageId}`}>{t("automationInstructions")}</Label>
            <Input id={`automation-instructions-${stageId}`} value={instructions} onChange={(event) => setInstructions(event.target.value)} maxLength={2000} />
          </div>
          <Button
            variant="outline"
            disabled={patch.isPending || title.trim() === ""}
            onClick={() => patch.mutate({ pipelineId, stageId, patch: { automation: { kind: "create_task", taskTitle: title.trim(), instructions, assignTo: "stage_owner" } } }, { onSuccess: () => toast.success(t("saved")) })}
          >
            {t("saved")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function Transitions({ pipeline }: { pipeline: Pipeline }) {
  const company = useCompany();
  const t = useTranslations("pipelines");
  const put = usePutTransitions(company.id);
  const [draft, setDraft] = useState<PipelineTransition[] | null>(null);
  const edges = draft ?? pipeline.transitions;
  const allowed = (from: string, to: string) => edges.some((edge) => edge.fromStageId === from && edge.toStageId === to);
  const toggle = (from: string, to: string, on: boolean) =>
    setDraft(on ? [...edges, { fromStageId: from, toStageId: to, requiresApproval: false }] : edges.filter((edge) => !(edge.fromStageId === from && edge.toStageId === to)));

  return (
    <Card>
      <CardContent className="flex flex-col gap-3 p-[21px]">
        <h2 className="text-[15px] font-medium text-foreground">{t("transitions")}</h2>
        <p className="text-[12px] text-muted-foreground">{t("transitionsHint")}</p>
        <div className="overflow-x-auto">
          <table className="text-[12px]">
            <thead>
              <tr>
                <th className="px-2 py-1 text-left font-medium text-muted-foreground">{t("allow")}</th>
                {pipeline.stages.map((stage) => (
                  <th key={stage.id} className="px-2 py-1 text-left font-medium text-muted-foreground">
                    {stage.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {pipeline.stages.map((from) => (
                <tr key={from.id}>
                  <th className="px-2 py-1 text-left font-medium text-foreground">{from.name}</th>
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
        <div className="flex items-center gap-2">
          <div className="flex-1" />
          <Button
            variant="default"
            disabled={draft === null || put.isPending}
            onClick={() =>
              put.mutate(
                { pipelineId: pipeline.id, transitions: edges },
                {
                  onSuccess: () => {
                    setDraft(null);
                    toast.success(t("transitionsSaved"));
                  },
                },
              )
            }
          >
            {t("saveTransitions")}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
