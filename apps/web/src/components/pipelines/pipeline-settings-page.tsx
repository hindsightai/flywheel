"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Pipeline, PipelineTransition } from "@hindsight-os/shared";
import { Badge, Button, Card, CardContent, Checkbox, Input, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Switch } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { useAddStage, useDeletePipeline, usePatchStage, usePipeline, usePipelineHealth, usePutTransitions, useRemoveStage } from "@/lib/api/pipelines";
import { useSkills } from "@/lib/api/skills";
import { useBusinessFunctions } from "@/lib/api/teams";
import { functionHref } from "@/components/nav-items";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { Disclosure } from "@/components/disclosure";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { formatDateTime } from "@/lib/format";

const NOBODY = "nobody";
const NO_SKILL = "none";

const slugOf = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);

/**
 * A function's stage settings: its stages, who works each one, and the graph of legal moves.
 *
 * A task moved to a stage is assigned to the stage's owner. The health card counts the function's tasks per stage.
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
  // Back goes to the function whose stages these are. A pipeline with no function goes to the organization.
  const owner = useBusinessFunctions(company.id).data?.items.find((fn) => fn.pipelineId === pipelineId);
  const back = owner ? functionHref(company.slug, owner.slug) : `/c/${company.slug}`;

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
              <Link href={back}>{t("back")}</Link>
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
                <span className={stage.overdueCount > 0 ? "text-warning-text" : "text-muted-foreground"}>{t("overdue", { count: stage.overdueCount })}</span>
                <span className={stage.blockedCount > 0 ? "text-warning-text" : "text-muted-foreground"}>{t("blocked", { count: stage.blockedCount })}</span>
                {stage.oldestEnteredAt ? <span className="text-muted-foreground">{t("oldest", { when: formatDateTime(stage.oldestEnteredAt) })}</span> : null}
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      <Stages pipeline={current} teamId={owner?.teamId ?? null} />
      <Transitions pipeline={current} />
    </PageContainer>
  );
}

/** `teamId` is the team of the pipeline's function. A stage can name a skill of that team or of the organization. */
function Stages({ pipeline, teamId }: { pipeline: Pipeline; teamId: string | null }) {
  const company = useCompany();
  const t = useTranslations("pipelines");
  const agents = useAgents(company.id);
  // The server refuses any other skill, a skill that is off, and a skill with the slug of a built-in skill.
  // The organization's skills come first, then the team's, each by name.
  const every = useSkills(company.id).data?.items ?? [];
  const builtInSlugs = new Set(every.filter((skill) => skill.builtIn).map((skill) => skill.slug));
  const skills = every
    .filter((skill) => skill.enabled && !builtInSlugs.has(skill.slug) && (skill.teamId === null || skill.teamId === teamId))
    .sort((a, b) => Number(a.teamId !== null) - Number(b.teamId !== null) || a.name.localeCompare(b.name));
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
                      {(agents.data ?? []).filter((agent) => agent.status !== "retired").map((agent) => (
                        <SelectItem key={agent.id} value={agent.id}>
                          {agent.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex min-w-[170px] flex-col gap-1.5">
                  <Label htmlFor={`skill-${stage.id}`}>{t("skill")}</Label>
                  <Select
                    value={stage.skillId ?? NO_SKILL}
                    onValueChange={(value) => patch.mutate({ pipelineId: pipeline.id, stageId: stage.id, patch: { skillId: value === NO_SKILL ? null : value } })}
                  >
                    <SelectTrigger id={`skill-${stage.id}`} aria-label={t("skill")}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NO_SKILL}>{t("noSkill")}</SelectItem>
                      {skills.map((skill) => (
                        <SelectItem key={skill.id} value={skill.id}>
                          {skill.name}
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
                    input: { key: slugOf(name), name: name.trim(), description: "", position: pipeline.stages.length, ownerAgentId: null, isTerminal: false, slaMinutes: null },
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

function Transitions({ pipeline }: { pipeline: Pipeline }) {
  const company = useCompany();
  const t = useTranslations("pipelines");
  const put = usePutTransitions(company.id);
  const [draft, setDraft] = useState<PipelineTransition[] | null>(null);
  const edges = draft ?? pipeline.transitions;
  const allowed = (from: string, to: string) => edges.some((edge) => edge.fromStageId === from && edge.toStageId === to);
  const toggle = (from: string, to: string, on: boolean) =>
    setDraft(on ? [...edges, { fromStageId: from, toStageId: to }] : edges.filter((edge) => !(edge.fromStageId === from && edge.toStageId === to)));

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
