"use client";

import { GraduationCap, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Agent, Skill } from "@hindsight-os/shared";
import { Badge, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgentSkills, useGiveAgentSkill, useSkills, useTakeAgentSkill } from "@/lib/api/skills";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { TableSkeleton } from "@/components/page-skeleton";

const HEADING = "text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground";
const LIST = "flex flex-col overflow-hidden rounded-lg border border-border bg-card";
const ROW = "flex flex-wrap items-center gap-3 border-b border-border/40 px-[21px] py-3 last:border-b-0";

/**
 * The skills of one agent. Every run reads each of them in full, after the charter, so they are part of what the
 * agent is told. The page could not show them: a person opened each skill to see who held it.
 */
export function AgentSkills({ companyId, slug, agent }: { companyId: string; slug: string; agent: Agent }) {
  const t = useTranslations("agents.skills");
  const mine = useAgentSkills(companyId, agent.id);
  const all = useSkills(companyId);
  const give = useGiveAgentSkill(companyId, agent.id);
  const take = useTakeAgentSkill(companyId, agent.id);

  if (mine.isPending) return <TableSkeleton rows={3} />;
  if (mine.error) return <ErrorState error={mine.error} onRetry={() => void mine.refetch()} />;

  const held = new Set(mine.data.items.map((skill) => skill.id));
  const addable = (all.data?.items ?? []).filter((skill) => !held.has(skill.id) && !skill.builtIn);
  const locked = agent.status === "retired" || give.isPending || take.isPending;

  const add = (
    <Select
      value=""
      disabled={locked || addable.length === 0}
      onValueChange={(skillId) => {
        const skill = addable.find((candidate) => candidate.id === skillId);
        give.mutate(skillId, { onSuccess: () => toast.success(t("added", { skill: skill?.slug ?? "", name: agent.name })) });
      }}
    >
      <SelectTrigger aria-label={t("add")} className="h-8 w-auto gap-2 text-[13px]">
        <SelectValue placeholder={addable.length === 0 && all.data ? t("noneLeft", { name: agent.name }) : t("add")} />
      </SelectTrigger>
      <SelectContent>
        {addable.map((skill) => (
          <SelectItem key={skill.id} value={skill.id}>
            <span className="font-mono text-[12px]">{skill.slug}</span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  if (mine.data.items.length === 0 && mine.data.everyAgent.length === 0) return <EmptyState icon={GraduationCap} title={t("empty", { name: agent.name })} description={t("emptyHint", { name: agent.name })} action={add} />;

  const row = (skill: Skill, end: React.ReactNode) => (
    <li key={skill.id} className={ROW}>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex flex-wrap items-center gap-2">
          <Link href={`/c/${slug}/skills/studio/${skill.id}`} className="font-mono text-[13px] text-foreground hover:underline">
            {skill.slug}
          </Link>
          {skill.declaredVersion ? <span className="font-mono text-[11px] text-muted-foreground">{t("version", { version: skill.declaredVersion })}</span> : null}
          {skill.enabled ? null : (
            <Badge variant="warning" title={t("offMeans")}>
              {t("off")}
            </Badge>
          )}
        </span>
        <span className="text-[12px] leading-[17px] text-muted-foreground">{skill.description}</span>
      </div>
      {end}
    </li>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[12px] leading-[17px] text-muted-foreground">{t("hint", { name: agent.name })}</p>
        {add}
      </div>
      {mine.data.items.length > 0 ? (
        <section className="flex flex-col gap-2">
          <h3 className={HEADING}>{t("given", { name: agent.name })}</h3>
          <ul className={LIST}>
            {mine.data.items.map((skill) =>
              row(
                skill,
                <button
                  type="button"
                  disabled={locked}
                  aria-label={t("remove", { skill: skill.slug })}
                  className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
                  onClick={() => take.mutate(skill.id, { onSuccess: () => toast.success(t("removed", { skill: skill.slug, name: agent.name })) })}
                >
                  <X className="size-3.5" aria-hidden />
                </button>,
              ),
            )}
          </ul>
        </section>
      ) : null}
      {mine.data.required.length > 0 ? (
        <section className="flex flex-col gap-2">
          <h3 className={HEADING}>{t("required")}</h3>
          <ul className={LIST}>
            {mine.data.required.map(({ skill, requiredBy }) => row(skill, <span className="text-[12px] text-muted-foreground">{t("requiredBy", { skills: requiredBy.join(", ") })}</span>))}
          </ul>
        </section>
      ) : null}
      {mine.data.everyAgent.length > 0 ? (
        <section className="flex flex-col gap-2">
          <h3 className={HEADING}>{t("everyAgent")}</h3>
          <ul className={LIST}>{mine.data.everyAgent.map((skill) => row(skill, null))}</ul>
        </section>
      ) : null}
    </div>
  );
}
