"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Routine, RoutineSkill, Skill } from "@hindsight-os/shared";
import { Button, Checkbox, Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle, DialogTrigger, Input } from "@hindsight-os/ui";
import { useCompany } from "@/components/company-context";
import { ErrorState } from "@/components/error-state";
import { Markdown } from "@/components/markdown";
import { CardSkeleton } from "@/components/page-skeleton";
import { DocumentChoice } from "@/components/documents/document-choice";
import { skillBody } from "@/components/skills/skill-text";
import { useSkill, useSkills } from "@/lib/api/skills";
import { useDocuments } from "@/lib/api/documents";
import { useBusinessFunctions } from "@/lib/api/teams";
import { usePatchRoutine } from "@/lib/api/routines";

function SkillInstructions({ skillId }: { skillId: string }) {
  const company = useCompany();
  const t = useTranslations("routines");
  const detail = useSkill(company.id, skillId);
  if (detail.isError) return <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />;
  if (!detail.data) return <CardSkeleton />;
  const file = detail.data.files.find((entry) => entry.path === "SKILL.md");
  return file?.body ? <Markdown slug={company.slug} topHeading={3}>{skillBody(file.body)}</Markdown> : <p>{t("noInstructions")}</p>;
}

function SkillReader({ skill, compact = false }: { skill: RoutineSkill; compact?: boolean }) {
  const t = useTranslations("routines");
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" className="h-auto max-w-full whitespace-normal break-words text-left text-primary" aria-label={t("inspectSkill", { name: skill.name })}>
          {compact ? t("inspect") : skill.name}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-3xl">
        <DialogTitle className="break-words pr-8">{skill.name}</DialogTitle>
        <DialogDescription>{skill.description}</DialogDescription>
        <SkillInstructions skillId={skill.id} />
      </DialogContent>
    </Dialog>
  );
}

export function RoutineResources({ routine, kind, pipelineId = null }: { routine: Routine; kind: "skills" | "documents"; pipelineId?: string | null }) {
  const t = useTranslations("routines");
  const company = useCompany();
  const patch = usePatchRoutine(company.id);
  const skills = kind === "skills";
  const saved = skills ? routine.skills.map(skill => skill.slug).sort() : routine.documentIds;
  const [draft, setDraft] = useState<string[] | null>(null);
  const [filter, setFilter] = useState("");
  const documents = useDocuments(company.id, { ownerKind: "pipeline", ownerId: pipelineId ?? "" }, { enabled: !skills && pipelineId !== null });
  const choose = skills ? t("chooseSkills") : t("chooseDocuments");
  function save() {
    if (draft === null) return;
    patch.mutate({ routineId: routine.id, patch: skills ? { skills: draft } : { documentIds: draft } }, {
      onSuccess: () => { setDraft(null); toast.success(t("saved")); },
    });
  }
  return (
    <section className="space-y-3 border-t border-border pt-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">{t(skills ? "skills.title" : "documents.title")}</h2>
        <Dialog open={draft !== null} onOpenChange={open => {
          if (patch.isPending) return;
          setFilter("");
          setDraft(open ? [...saved] : null);
        }}>
          <DialogTrigger asChild><Button variant="outline" size="sm">{choose}</Button></DialogTrigger>
          <DialogContent className="max-w-xl">
            <DialogTitle>{choose}</DialogTitle>
            <DialogDescription>{t(skills ? "skills.hint" : "documents.hint")}</DialogDescription>
            {draft !== null && (skills ? <RoutineSkills routine={routine} chosen={draft} onChange={setDraft} /> : <>
              <Input type="search" aria-label={t("findDocument")} placeholder={t("findDocument")} value={filter} onChange={event => setFilter(event.target.value)} />
              <DocumentChoice companyId={company.id} pipelineId={pipelineId} chosen={draft} onChange={setDraft} name="routine" filter={filter} />
            </>)}
            <DialogFooter>
              <Button variant="outline" disabled={patch.isPending} onClick={() => setDraft(null)}>{t("cancel")}</Button>
              <Button disabled={patch.isPending || JSON.stringify(saved) === JSON.stringify(draft)} onClick={save}>{t("save")}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
      {!skills && documents.isError ? <ErrorState error={documents.error} onRetry={() => void documents.refetch()} /> :
        saved.length === 0 ? <p className="text-sm text-muted-foreground">{t(skills ? "noSkillsSelected" : "noDocumentsAttached")}</p> :
        !skills && pipelineId && documents.isPending ? <CardSkeleton /> :
        <ul className="space-y-1 text-sm">{skills
          ? routine.skills.map(skill => <li key={skill.id}><SkillReader skill={skill} /></li>)
          : saved.map(id => <li key={id}>{documents.data?.find(doc => doc.id === id)?.title ?? t("otherDocument")}</li>)}</ul>}
    </section>
  );
}

/** From this many skills, the list gets a filter box. */
const SKILL_FILTER_FROM = 9;

/**
 * The skills a routine can name, as two groups of checkboxes: the skills of the team of its function, then the
 * organization skills. The server takes a team skill over an organization skill of the same slug, so the list
 * does not show the organization skill that a team skill hides.
 */
function RoutineSkills({ routine, chosen, onChange }: { routine: Routine; chosen: string[]; onChange: (slugs: string[]) => void }) {
  const company = useCompany();
  const t = useTranslations("routines.skills");
  const skills = useSkills(company.id);
  const functions = useBusinessFunctions(company.id);
  const [filter, setFilter] = useState("");
  const teamId = functions.data?.items.find((fn) => fn.id === routine.businessFunctionId)?.teamId ?? null;
  const { team, organization } = useMemo(() => {
    const all = skills.data?.items ?? [];
    const ofTeam = teamId ? all.filter((skill) => skill.teamId === teamId) : [];
    const taken = new Set(ofTeam.map((skill) => skill.slug));
    return { team: ofTeam, organization: all.filter((skill) => skill.teamId === null && !taken.has(skill.slug)) };
  }, [skills.data, teamId]);
  const total = team.length + organization.length;
  const needle = filter.trim().toLowerCase();
  if (functions.isError) return <ErrorState error={functions.error} onRetry={() => void functions.refetch()} />;
  const matches = (skill: Skill) => needle === "" || skill.name.toLowerCase().includes(needle) || skill.slug.includes(needle) || skill.description.toLowerCase().includes(needle);
  const toggle = (slug: string, on: boolean) => onChange([...chosen.filter((other) => other !== slug), ...(on ? [slug] : [])].sort());
  const groups = [
    { key: "team", label: t("team"), items: team.filter(matches) },
    { key: "organization", label: t("organization"), items: organization.filter(matches) },
  ].filter((group) => group.items.length > 0);
  const checked = [...team, ...organization].filter((skill) => chosen.includes(skill.slug)).length;

  return (
    <div className="flex flex-col gap-1.5" data-testid="routine-skills">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[13px] font-medium leading-none text-foreground">{t("title")}</span>
        {total > 0 ? <span className="text-[12px] tabular-nums text-muted-foreground">{t("checked", { checked, total })}</span> : null}
      </div>

      {skills.isError ? <ErrorState error={skills.error} onRetry={() => void skills.refetch()} /> : null}
      {skills.isError || skills.isPending || functions.isPending ? null : total === 0 ? (
        <p className="text-[13px] text-muted-foreground">{t("none")}</p>
      ) : (
        <div className="flex flex-col gap-3 pt-1.5">
          {total >= SKILL_FILTER_FROM ? <Input type="search" aria-label={t("filter")} placeholder={t("filter")} value={filter} onChange={(event) => setFilter(event.target.value)} className="sm:max-w-[320px]" /> : null}
          {groups.length === 0 ? <p className="text-[13px] text-muted-foreground">{t("noMatch")}</p> : null}
          {/* A long list scrolls inside its own box, so the Save button stays near the instructions. */}
          <div className="flex max-h-[40vh] flex-col gap-4 overflow-y-auto overscroll-contain">
            {groups.map((group) => (
              <fieldset key={group.key} className="flex min-w-0 flex-col">
                <legend className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{group.label}</legend>
                <ul className="divide-y divide-border rounded-md border border-border">
                  {group.items.map((skill) => {
                    const id = `routine-skill-${skill.id}`;
                    return (
                      <li key={skill.id} className="flex items-start gap-2 pr-2">
                        <label htmlFor={id} className="flex min-w-0 flex-1 cursor-pointer items-start gap-3 px-3 py-2.5 hover:bg-muted/40">
                          <Checkbox
                            id={id}
                            className="mt-px"
                            checked={chosen.includes(skill.slug)}
                            aria-labelledby={`${id}-name`}
                            aria-describedby={skill.description ? `${id}-description` : undefined}
                            onCheckedChange={(next) => toggle(skill.slug, next === true)}
                          />
                          <span className="flex min-w-0 flex-col gap-0.5">
                            <span id={`${id}-name`} className="text-[13px] break-words font-medium leading-4 text-foreground">
                              {skill.name}
                            </span>
                            {skill.description ? (
                              <span id={`${id}-description`} className="line-clamp-2 text-[12px] leading-[17px] text-muted-foreground">
                                {skill.description}
                              </span>
                            ) : null}
                          </span>
                        </label>
                        <SkillReader skill={skill} compact />
                      </li>
                    );
                  })}
                </ul>
              </fieldset>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
