"use client";

import { BookOpen, BookOpenCheck, ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import type { PipelineStage, Skill, StageHistory } from "@hindsight-os/shared";
import { Badge, DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useCompany } from "@/components/company-context";
import { Markdown } from "@/components/markdown";
import { useAgents } from "@/lib/api/agents";
import { usePatchStage } from "@/lib/api/pipelines";
import { useSkills } from "@/lib/api/skills";
import { formatMonthDay } from "@/lib/format";
import { SectionAction } from "./section";
import { skillBody } from "@/components/skills/skill-text";
import { useWriterWords } from "./writer-words";

const NO_SKILL = "none";

/**
 * The skills that a stage can use. The server refuses any other skill, a skill that is off, and a skill with the
 * slug of a built-in skill. The skills of the organization come first, then the skills of the team, each by name.
 */
function useStageSkills(teamId: string | null): Skill[] {
  const company = useCompany();
  const every = useSkills(company.id).data?.items ?? [];
  const builtInSlugs = new Set(every.filter((skill) => skill.builtIn).map((skill) => skill.slug));
  return every
    .filter((skill) => skill.enabled && !builtInSlugs.has(skill.slug) && (skill.teamId === null || skill.teamId === teamId))
    .sort((a, b) => Number(a.teamId !== null) - Number(b.teamId !== null) || a.name.localeCompare(b.name));
}

/** The person chooses the skill of a stage, or none. `teamId` is the team of the function of the stage. */
export function SkillPicker({ pipelineId, stage, teamId }: { pipelineId: string; stage: PipelineStage; teamId: string | null }) {
  const company = useCompany();
  const t = useTranslations("pipelines.stage");
  const skills = useStageSkills(teamId);
  const patch = usePatchStage(company.id);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <SectionAction disabled={patch.isPending}>
          {stage.skillId ? t("useAnotherSkill") : t("chooseSkill")}
          <ChevronDown aria-hidden />
        </SectionAction>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-[320px] max-w-[min(440px,calc(100vw-32px))] overflow-y-auto">
        <DropdownMenuRadioGroup value={stage.skillId ?? NO_SKILL} onValueChange={(value) => patch.mutate({ pipelineId, stageId: stage.id, patch: { skillId: value === NO_SKILL ? null : value } })}>
          <DropdownMenuRadioItem value={NO_SKILL}>{t("noSkillOption")}</DropdownMenuRadioItem>
          {skills.map((skill) => (
            <DropdownMenuRadioItem key={skill.id} value={skill.id} className="font-mono text-[12px]">
              {skill.name}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The skill of a stage as its owner reads it: the name, the description and the full text. The line under the text
 * gives the writer of the current version when the history holds that version. A stage with no skill says so.
 */
export function StageSkillText({ stage, history }: { stage: PipelineStage; history: StageHistory }) {
  const company = useCompany();
  const t = useTranslations("pipelines.stage");
  const skill = history.stage.skill;
  const owned = useSkills(company.id).data?.items.find((item) => item.id === stage.skillId);
  const agents = useAgents(company.id).data ?? [];
  // An agent that holds the skill reads it in each run. The run of a task of the stage reads it from the stage.
  const holders = (owned?.agentIds ?? []).flatMap((id) => agents.find((agent) => agent.id === id && agent.status !== "retired")?.name ?? []);
  const writerWords = useWriterWords();
  if (!skill || !stage.skillId) return <p className="max-w-[68ch] text-[13px] leading-[19px] text-warning-text">{t("noSkill")}</p>;
  const current = history.items.find((item) => item.kind === "skill_version" && item.versionNumber === skill.version);
  const body = history.skillText ? skillBody(history.skillText) : "";
  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <div className="flex min-w-0 items-start gap-2">
        <BookOpen className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
          <span className="break-all font-mono text-[12px] leading-[19px] text-foreground">{skill.slug}</span>
          {owned ? <Badge variant="outline" className="text-muted-foreground">{owned.teamId === null ? t("organizationSkill") : t("teamSkill")}</Badge> : null}
        </span>
      </div>
      {skill.description ? <p className="max-w-[68ch] text-[13px] leading-[19px] text-muted-foreground">{skill.description}</p> : null}
      {body ? (
        <div className="rounded-[8px] border border-border bg-background px-3.5 py-3" data-testid="skill-text">
          <Markdown topHeading={4} className="gap-2 text-[12.5px] [&>*:first-child]:mt-0 [&_p]:max-w-[70ch]">
            {body}
          </Markdown>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[12px] leading-[17px] text-muted-foreground">
        <Link href={`/c/${company.slug}/skills/studio/${stage.skillId}`} className="font-medium text-primary underline-offset-4 hover:underline">
          {t("openSkill")}
        </Link>
        {skill.version === null ? null : (
          <span>{current ? t("skillVersionBy", { n: skill.version, writer: writerWords(current.writer).name, date: formatMonthDay(current.at) }) : t("skillVersion", { n: skill.version })}</span>
        )}
      </div>
      <p className="flex gap-1.5 text-[12px] leading-[17px] text-muted-foreground">
        <BookOpenCheck className="mt-px size-3.5 shrink-0" aria-hidden />
        {[t("skillRead"), holders.length > 0 ? t("skillHeld", { count: holders.length, agents: new Intl.ListFormat("en", { type: "conjunction" }).format(holders) }) : null].filter((line) => line !== null).join(" ")}
      </p>
    </div>
  );
}
