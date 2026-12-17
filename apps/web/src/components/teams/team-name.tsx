"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { Slug, SLUG_MAX_LENGTH, type Team } from "@hindsightai/shared";
import { Button, Input } from "@hindsightai/ui";
import { usePathname, useRouter } from "@/i18n/navigation";
import { useApiErrorMessage } from "@/lib/api/errors";
import { useChangeTeamSlug, useRenameTeam } from "@/lib/api/teams";
import { useCompany } from "@/components/company-context";
import { Field, fieldControlProps } from "@/components/field";
import { moveTeamPath } from "@/components/nav-items";

/**
 * UX fixes, Task 5: the team's name, which the person changes here, and the slug of the team's address beside it.
 *
 * The team takes the name of its function until the person renames it. A renamed team keeps its name when the
 * lead names the function in the plan.
 */
export function TeamName({ team }: { team: Pick<Team, "id" | "name" | "slug" | "taskKey"> }) {
  const company = useCompany();
  const t = useTranslations("teams");
  const catalog = useTranslations("catalog");
  const rename = useRenameTeam(company.id);
  const [name, setName] = useState(team.name);
  const trimmed = name.trim();
  const canSave = trimmed !== "" && trimmed !== team.name && !rename.isPending;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (canSave) rename.mutate({ teamId: team.id, name: trimmed });
  };

  return (
    <section className="flex flex-col gap-6" data-testid="team-name">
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
      {team.taskKey && (
        <Field id="team-task-key" label={catalog("taskAbbreviation")}>
          <Input id="team-task-key" value={team.taskKey} readOnly className="max-w-[480px] font-mono" />
        </Field>
      )}
      <TeamSlug team={team} />
    </section>
  );
}

/**
 * The slug in the team's address. Saving it moves the browser to the same page at the new address.
 *
 * The rules are the server's `Slug`: lowercase letters, digits and single hyphens. The server refuses a slug another
 * team holds now or held before, and the field shows its message. The old address keeps opening the team.
 */
function TeamSlug({ team }: { team: { id: string; slug: string } }) {
  const company = useCompany();
  const t = useTranslations("teams");
  const change = useChangeTeamSlug(company.id);
  const errorMessage = useApiErrorMessage();
  const pathname = usePathname();
  const router = useRouter();
  const [slug, setSlug] = useState(team.slug);
  const wanted = slug.trim();
  const malformed = wanted !== "" && wanted !== team.slug && !Slug.safeParse(wanted).success;
  const error = malformed ? t("slugRules") : change.error ? errorMessage(change.error) : undefined;
  const canSave = wanted !== "" && wanted !== team.slug && !malformed && !change.isPending;
  const hint = t("slugHint", { max: SLUG_MAX_LENGTH, address: `/c/${company.slug}/teams/${wanted || team.slug}` });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSave) return;
    change.mutate(
      { teamId: team.id, slug: wanted },
      { onSuccess: (changed) => router.replace(moveTeamPath(company.slug, pathname, changed.slug)) },
    );
  };

  return (
    <form onSubmit={submit} className="flex max-w-[480px] flex-col gap-3">
      <Field id="team-slug" label={t("slugLabel")} hint={hint} error={error}>
        <Input
          id="team-slug"
          value={slug}
          maxLength={SLUG_MAX_LENGTH}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          onChange={(event) => {
            setSlug(event.target.value);
            if (change.error) change.reset();
          }}
          {...fieldControlProps("team-slug", { error, hint })}
        />
      </Field>
      <div>
        <Button type="submit" variant="outline" disabled={!canSave}>
          {t("slugSave")}
        </Button>
      </div>
    </form>
  );
}
