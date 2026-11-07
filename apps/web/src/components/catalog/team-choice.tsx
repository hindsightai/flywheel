"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { ANY_WORK_CATEGORY, defaultTeamName, type SolutionCategory, type SolutionTeamChoice } from "@hindsight-os/shared";
import { cn, Input, Label, RadioGroup, RadioGroupItem } from "@hindsight-os/ui";

/** The radio value of "New team". A team id is a uuid, so it never equals this. */
const NEW = "new";

interface TeamOption {
  id: string;
  name: string;
}

/**
 * The choice the page makes before the person touches the field. Section 3.2 of the functional teams design.
 *
 * The existing team whose name equals the category's default name, else a new team with that name. The match is
 * exact and case-sensitive, the same rule the server uses. "Build your own" always starts a new team.
 */
export function defaultTeamChoice(teams: readonly TeamOption[], category: SolutionCategory): SolutionTeamChoice {
  const name = defaultTeamName(category);
  const match = category === ANY_WORK_CATEGORY ? undefined : teams.find((team) => team.name === name);
  return match ? { kind: "existing", teamId: match.id } : { kind: "new", name };
}

/**
 * The team the new function joins: one of the organization's teams, or a new team by name.
 *
 * An organization with no teams has nothing to pick from, so the field is the name alone.
 */
export function TeamChoice({
  teams,
  defaultName,
  value,
  onChange,
  className,
}: {
  teams: readonly TeamOption[];
  defaultName: string;
  value: SolutionTeamChoice;
  onChange: (next: SolutionTeamChoice) => void;
  className?: string;
}) {
  const t = useTranslations("catalog");
  const id = useId();
  // The name stays when the person picks an existing team and comes back to "New team".
  const [draftName, setDraftName] = useState(value.kind === "new" ? value.name : defaultName);
  const name = value.kind === "new" ? value.name : draftName;

  const rename = (next: string) => {
    setDraftName(next);
    onChange({ kind: "new", name: next });
  };
  const nameField = (labelled: boolean) => (
    <Input id={`${id}-name`} value={name} aria-label={labelled ? undefined : t("teamName")} onChange={(event) => rename(event.target.value)} className="h-11 max-w-[320px] text-sm sm:h-9" />
  );

  return (
    <div className={cn("flex flex-col gap-3", className)}>
      <h2 id={`${id}-label`} className="text-base font-semibold text-foreground">
        {t("team")}
      </h2>
      {teams.length === 0 ? (
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-name`} className="text-sm">
            {t("teamName")}
          </Label>
          {nameField(true)}
        </div>
      ) : (
        <RadioGroup
          aria-labelledby={`${id}-label`}
          value={value.kind === "existing" ? value.teamId : NEW}
          onValueChange={(next) => onChange(next === NEW ? { kind: "new", name: draftName } : { kind: "existing", teamId: next })}
        >
          {teams.map((team) => (
            <div key={team.id} className="flex items-center gap-3">
              <RadioGroupItem id={`${id}-${team.id}`} value={team.id} />
              <Label htmlFor={`${id}-${team.id}`} className="flex min-h-11 flex-1 cursor-pointer items-center text-sm font-normal sm:min-h-8">
                {t("addToTeam", { name: team.name })}
              </Label>
            </div>
          ))}
          <div className="flex items-center gap-3">
            <RadioGroupItem id={`${id}-${NEW}`} value={NEW} />
            <Label htmlFor={`${id}-${NEW}`} className="flex min-h-11 flex-1 cursor-pointer items-center text-sm font-normal sm:min-h-8">
              {t("newTeam")}
            </Label>
          </div>
          {value.kind === "new" ? <div className="pl-7">{nameField(false)}</div> : null}
        </RadioGroup>
      )}
    </div>
  );
}
