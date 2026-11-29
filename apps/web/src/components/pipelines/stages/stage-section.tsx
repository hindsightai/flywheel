"use client";

import { useState } from "react";
import { ChevronDown, Pencil } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Pipeline, PipelineHealth, PipelineStage } from "@hindsight-os/shared";
import { Button, Card, DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger, Identity, Skeleton, Textarea } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useCompany } from "@/components/company-context";
import { ErrorState } from "@/components/error-state";
import { useAgents } from "@/lib/api/agents";
import { usePatchStage, useStageHistory } from "@/lib/api/pipelines";
import { formatDateTime } from "@/lib/format";
import { Section, SectionAction } from "./section";
import { StageHistoryList } from "./stage-history";
import { StageMore, StagePlace } from "./stage-place";
import { SkillPicker, StageSkillText } from "./stage-skill";

const NOBODY = "nobody";

/**
 * One stage in full: its owner, what it hands over, the skill that its owner follows, its rules, its history and
 * its place in the order. The stage row of the pipeline gives the first 2 parts. The history read gives the rest.
 * `teamId` is the team of the function. `rulesHref` is the page where the person changes rules.
 */
export function StageSection({ pipeline, stage, health, teamId, rulesHref }: { pipeline: Pipeline; stage: PipelineStage; health: PipelineHealth["stages"][number] | undefined; teamId: string | null; rulesHref: string | null }) {
  const company = useCompany();
  const t = useTranslations("pipelines");
  const history = useStageHistory(company.id, pipeline.id, stage.id);
  const first = history.data?.pages[0];
  const items = history.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <Card className="flex min-w-0 flex-col" data-testid={`stage-${stage.id}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-4 py-4 @[700px]:px-[21px]">
        <h2 className="min-w-0 break-words text-[18px] font-semibold leading-6 tracking-tight text-foreground">{stage.name}</h2>
        <span className="font-mono text-[12px] text-muted-foreground">{stage.key}</span>
        <span className="flex-1" />
        <span className="flex flex-wrap items-center gap-x-3 text-[13px] tabular-nums text-muted-foreground" data-testid={`health-${stage.id}`}>
          <span>{t("open", { count: health?.openCount ?? stage.openCount })}</span>
          {health && health.overdueCount > 0 ? <span className="text-warning-text">{t("overdue", { count: health.overdueCount })}</span> : null}
          {health && health.blockedCount > 0 ? <span className="text-warning-text">{t("blocked", { count: health.blockedCount })}</span> : null}
          {health?.oldestEnteredAt ? <span>{t("oldest", { when: formatDateTime(health.oldestEnteredAt) })}</span> : null}
        </span>
      </div>

      <Owner pipelineId={pipeline.id} stage={stage} />
      <HandsOver pipelineId={pipeline.id} stage={stage} />

      {history.isError ? (
        <div className="border-b border-border/60 px-4 py-4 @[700px]:px-[21px]">
          <ErrorState error={history.error} onRetry={() => void history.refetch()} />
        </div>
      ) : !first ? (
        <div className="flex flex-col gap-2 border-b border-border/60 px-4 py-4 @[700px]:px-[21px]" aria-busy data-testid="stage-loading">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-24" />
          <Skeleton className="h-4 w-56" />
        </div>
      ) : (
        <>
          <Section title={t("stage.how")} action={<SkillPicker pipelineId={pipeline.id} stage={stage} teamId={teamId} />}>
            <StageSkillText stage={stage} history={{ ...first, items }} />
          </Section>
          {first.stage.rules.length > 0 ? (
            <Section
              title={t("stage.rules")}
              action={
                rulesHref ? (
                  <Link href={rulesHref} className="text-[12px] font-medium text-primary underline-offset-4 hover:underline">
                    {t("stage.changeRules")}
                  </Link>
                ) : null
              }
            >
              <ul className="flex flex-col gap-2">
                {first.stage.rules.map((rule, at) => (
                  <li key={at} className="flex flex-col gap-1.5 rounded-[10px] border border-border px-3.5 py-3">
                    <blockquote className="max-w-[68ch] break-words text-[14px] leading-[21px] text-foreground">{`“${rule.text}”`}</blockquote>
                    <p className="text-[12px] leading-[17px] text-muted-foreground">{[t("stage.ruleRead"), rule.roleKey ? t("stage.ruleRole", { role: rule.roleKey }) : null].filter((line) => line !== null).join(" ")}</p>
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}
          <Section title={t("history.title")}>
            <StageHistoryList
              items={items}
              currentVersion={first.stage.skill?.version ?? null}
              hasMore={history.hasNextPage}
              loadingMore={history.isFetchingNextPage}
              onShowMore={() => void history.fetchNextPage()}
              onWentBack={() => void history.refetch()}
            />
          </Section>
          <Section title={t("stage.place")}>
            <StagePlace pipeline={pipeline} stage={stage} inFull={first.stage} />
          </Section>
        </>
      )}
      <StageMore pipelineId={pipeline.id} stage={stage} />
    </Card>
  );
}

/** The agent that gets the tasks of the stage. The person chooses another agent, or nobody. */
function Owner({ pipelineId, stage }: { pipelineId: string; stage: PipelineStage }) {
  const company = useCompany();
  const t = useTranslations("pipelines.stage");
  const agents = useAgents(company.id);
  const patch = usePatchStage(company.id);
  return (
    <Section
      title={t("owner")}
      action={
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SectionAction aria-label={t("changeOwner")} disabled={patch.isPending}>
              {t("change")}
              <ChevronDown aria-hidden />
            </SectionAction>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="max-h-[320px] overflow-y-auto">
            <DropdownMenuRadioGroup value={stage.ownerAgentId ?? NOBODY} onValueChange={(value) => patch.mutate({ pipelineId, stageId: stage.id, patch: { ownerAgentId: value === NOBODY ? null : value } })}>
              <DropdownMenuRadioItem value={NOBODY}>{t("nobody")}</DropdownMenuRadioItem>
              {(agents.data ?? [])
                .filter((agent) => agent.status !== "retired")
                .map((agent) => (
                  <DropdownMenuRadioItem key={agent.id} value={agent.id}>
                    {agent.name}
                  </DropdownMenuRadioItem>
                ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      }
    >
      {stage.ownerAgentId && stage.ownerAgentName ? (
        <p className="flex items-center gap-2 text-[13px] font-medium leading-[19px] text-foreground">
          <Identity id={stage.ownerAgentId} name={stage.ownerAgentName} size="xs" aria-hidden />
          {stage.ownerAgentName}
        </p>
      ) : (
        <p className="max-w-[68ch] text-[13px] leading-[19px] text-warning-text">{t("noOwner")}</p>
      )}
    </Section>
  );
}

/** The description of the stage. The agent that writes the task of the stage reads it. The person edits it in place. */
function HandsOver({ pipelineId, stage }: { pipelineId: string; stage: PipelineStage }) {
  const company = useCompany();
  const t = useTranslations("pipelines");
  const patch = usePatchStage(company.id);
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <Section
      title={t("stage.handsOver")}
      action={
        draft === null ? (
          <SectionAction aria-label={t("stage.editHandsOver")} onClick={() => setDraft(stage.description)}>
            <Pencil aria-hidden />
            {t("stage.edit")}
          </SectionAction>
        ) : null
      }
    >
      {draft === null ? (
        stage.description ? (
          <p className="max-w-[68ch] whitespace-pre-wrap break-words text-[13px] leading-[19px] text-foreground">{stage.description}</p>
        ) : (
          <p className="max-w-[68ch] text-[13px] leading-[19px] text-muted-foreground">{t("stage.noDescription")}</p>
        )
      ) : (
        <form
          className="flex flex-col gap-2.5"
          onSubmit={(event) => {
            event.preventDefault();
            patch.mutate({ pipelineId, stageId: stage.id, patch: { description: draft.trim() } }, { onSuccess: () => setDraft(null) });
          }}
        >
          <Textarea autoFocus aria-label={t("stage.handsOver")} rows={3} maxLength={2000} value={draft} onChange={(event) => setDraft(event.target.value)} />
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setDraft(null)}>
              {t("cancel")}
            </Button>
            <Button type="submit" size="sm" disabled={draft.trim() === stage.description || patch.isPending}>
              {t("save")}
            </Button>
          </div>
        </form>
      )}
    </Section>
  );
}
