"use client";

import { useId, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { ANY_WORK_CATEGORY, defaultTeamName, type SolutionCategory, type SolutionTeamChoice } from "@hindsightai/shared";
import { cn, Input, Label } from "@hindsightai/ui";

/** The option value of "New team". A team id is a uuid, so it never equals this. */
const NEW = "new";

function suggestedKey(name: string): string {
  const letters = name.trim().normalize("NFKD").toUpperCase().replace(/\s+TEAM$/, "").replace(/[^A-Z]/g, "").slice(0, 6);
  return letters.length < 2 ? "TM" : letters;
}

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
    onChange({ ...value, kind: "new", name: next });
  };
  return (
    <div className={cn("grid gap-3", className)}>
      {teams.length > 0 && <div className="grid gap-1.5">
        <Label htmlFor={id}>{t("team")}</Label>
        <div className="relative">
          <select id={id} value={value.kind === "existing" ? value.teamId : NEW}
            className="h-11 w-full appearance-none rounded-md border border-input bg-card ps-3 pe-11 text-sm text-foreground"
            onChange={(event) => onChange(event.target.value === NEW ? { kind: "new", name: draftName } : { kind: "existing", teamId: event.target.value })}>
            <option value={NEW}>{t("newTeam")}</option>
            {teams.map((team) => <option key={team.id} value={team.id}>{t("addToTeam", { name: team.name })}</option>)}
          </select>
          <ChevronDown aria-hidden className="pointer-events-none absolute end-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        </div>
      </div>}
      {value.kind === "new" && <div className="grid gap-1.5">
        <Label htmlFor={`${id}-name`}>{t("teamName")}</Label>
        <Input id={`${id}-name`} value={name} onChange={(event) => rename(event.target.value)} className="h-11 text-sm" />
        <details>
          <summary className="cursor-pointer py-1 text-sm text-muted-foreground">{t("taskAbbreviation")}</summary>
          <Label className="sr-only" htmlFor={`${id}-key`}>{t("taskAbbreviation")}</Label>
        <Input id={`${id}-key`} maxLength={6} value={value.taskKey ?? ""}
          placeholder={suggestedKey(name)} aria-describedby={`${id}-key-help`}
          onChange={event => onChange({ ...value, taskKey: event.target.value.toUpperCase() || undefined })} />
        <span id={`${id}-key-help`} className="text-xs text-muted-foreground">
          {t(value.taskKey ? "chosenAbbreviationHint" : "taskAbbreviationHint", { example: `${value.taskKey || suggestedKey(name)}-1` })}
        </span>
        </details>
      </div>}
    </div>
  );
}
