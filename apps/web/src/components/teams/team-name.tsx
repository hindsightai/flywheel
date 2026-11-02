"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { Button, Input, SectionLabel } from "@hindsight-os/ui";
import { useRenameTeam } from "@/lib/api/teams";
import { useCompany } from "@/components/company-context";
import { Field, fieldControlProps } from "@/components/field";

/**
 * UX fixes, Task 5: the team's name, which the person changes here.
 *
 * The team takes the name of its function until the person renames it. A renamed team keeps its name when the
 * lead names the function in the plan.
 */
export function TeamName({ team }: { team: { id: string; name: string } }) {
  const company = useCompany();
  const t = useTranslations("teams");
  const rename = useRenameTeam(company.id);
  const [name, setName] = useState(team.name);
  const trimmed = name.trim();
  const canSave = trimmed !== "" && trimmed !== team.name && !rename.isPending;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (canSave) rename.mutate({ teamId: team.id, name: trimmed });
  };

  return (
    <section className="flex flex-col gap-3" data-testid="team-name">
      <SectionLabel>{t("nameSection")}</SectionLabel>
      <form onSubmit={submit} className="flex max-w-[480px] flex-col gap-3">
        <Field id="team-name" label={t("nameLabel")} hint={t("nameHint")}>
          <Input id="team-name" value={name} maxLength={120} onChange={(event) => setName(event.target.value)} {...fieldControlProps("team-name", { hint: t("nameHint") })} />
        </Field>
        <div>
          <Button type="submit" variant="outline" disabled={!canSave}>
            {t("nameSave")}
          </Button>
        </div>
      </form>
    </section>
  );
}
