"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { PartCounts } from "@hindsight-os/shared";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger, Button } from "@hindsight-os/ui";
import { useCompany } from "@/components/company-context";
import { useResetSkill } from "@/lib/api/skills";
import { SkillCompare } from "./skill-compare";

type SkillName = { id: string; name: string };

/** How much of the skill a version changed, 1 sentence for each kind of change that has a count. */
export function usePartCountsLine(): (parts: PartCounts) => string {
  const t = useTranslations("pipelines.history");
  return (parts) => {
    const lines = [
      parts.added > 0 ? t("parts.added", { count: parts.added }) : null,
      parts.changed > 0 ? t("parts.changed", { count: parts.changed, total: parts.partsBefore }) : null,
      parts.removed > 0 ? t("parts.removed", { count: parts.removed, total: parts.partsBefore }) : null,
    ].filter((line) => line !== null);
    return lines.length > 0 ? lines.join(" ") : t("parts.none");
  };
}

/**
 * What a person does with 1 version of a skill: compare it with the version before, and go back to that version.
 * `newest` is true when the version is the current version of the skill. Only that version offers the way back.
 * `onWentBack` runs after the person went back, so the caller loads its data again.
 */
export function SkillVersionActions({ skill, versionNumber, versionBefore, newest, onWentBack }: { skill: SkillName; versionNumber: number; versionBefore: number; newest: boolean; onWentBack: () => void }) {
  const t = useTranslations("pipelines.history");
  const [comparing, setComparing] = useState(false);
  return (
    <div className="flex flex-wrap gap-1.5">
      <RowButton onClick={() => setComparing(true)}>{t("compareWith", { n: versionBefore })}</RowButton>
      {newest ? <GoBack skill={skill} to={versionBefore} onWentBack={onWentBack} /> : null}
      {comparing ? <SkillCompare skill={skill} versionNumber={versionNumber} against={versionBefore} onClose={() => setComparing(false)} /> : null}
    </div>
  );
}

function RowButton(props: Omit<React.ComponentProps<typeof Button>, "className" | "variant" | "size">) {
  return <Button variant="outline" size="sm" className="h-7 px-2.5 text-[12px]" {...props} />;
}

/** The way back to the version before. The person confirms first. The server answers a refusal in words, and the hook shows it. */
function GoBack({ skill, to, onWentBack }: { skill: SkillName; to: number; onWentBack: () => void }) {
  const company = useCompany();
  const t = useTranslations("pipelines");
  const reset = useResetSkill(company.id);
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <RowButton disabled={reset.isPending}>{t("history.goBackTo", { n: to })}</RowButton>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("history.goBackTitle", { n: to })}</AlertDialogTitle>
          <AlertDialogDescription>{t("history.goBackDescription", { n: to, skill: skill.name })}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
          <AlertDialogAction
            onClick={() =>
              reset.mutate(
                { skillId: skill.id, versionNumber: to },
                {
                  onSuccess: () => {
                    toast.success(t("history.wentBack", { n: to }));
                    onWentBack();
                  },
                },
              )
            }
          >
            {t("history.goBackTo", { n: to })}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
