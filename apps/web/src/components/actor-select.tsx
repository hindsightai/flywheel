"use client";

import { useTranslations } from "next-intl";
import type { Actor, Agent, User } from "@hindsight-os/shared";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@hindsight-os/ui";

/** Radix Select items cannot have an empty value, so "nobody" is this sentinel. */
const NONE = "none";

export const encodeActor = (actor: Actor | null): string => (actor ? `${actor.kind}:${actor.id}` : NONE);

export function decodeActor(value: string): Actor | null {
  if (value === NONE) return null;
  const separator = value.indexOf(":");
  const kind = value.slice(0, separator);
  const id = value.slice(separator + 1);
  return kind === "agent" || kind === "user" ? { kind, id } : null;
}

/** The spec §5 actor pattern as one picker: agents that are not retired, plus the operator from /me. Used for assignee, lead, owner, and the assignee filter. */
export function ActorSelect({
  id,
  value,
  onChange,
  agents,
  person,
  noneLabel,
  ariaLabel,
  disabled,
  className,
  ...aria
}: {
  id?: string | undefined;
  value: Actor | null;
  onChange: (actor: Actor | null) => void;
  agents: Agent[];
  person: User | null;
  noneLabel?: string | undefined;
  ariaLabel?: string | undefined;
  disabled?: boolean | undefined;
  className?: string | undefined;
  "aria-describedby"?: string | undefined;
  "aria-invalid"?: boolean | undefined;
}) {
  const t = useTranslations("tasks");
  const options = agents.filter((agent) => agent.status !== "retired");
  return (
    <Select value={encodeActor(value)} onValueChange={(next) => onChange(decodeActor(next))} {...(disabled ? { disabled: true } : {})}>
      <SelectTrigger id={id} aria-label={ariaLabel} className={className} {...aria}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NONE}>{noneLabel ?? t("unassigned")}</SelectItem>
        {options.length > 0 ? (
          <SelectGroup>
            <SelectLabel>{t("agents")}</SelectLabel>
            {options.map((agent) => (
              <SelectItem key={agent.id} value={`agent:${agent.id}`} description={agent.title}>
                {agent.name}
              </SelectItem>
            ))}
          </SelectGroup>
        ) : null}
        {person ? (
          <SelectGroup>
            <SelectLabel>{t("people")}</SelectLabel>
            <SelectItem value={`user:${person.id}`}>{person.displayName}</SelectItem>
          </SelectGroup>
        ) : null}
      </SelectContent>
    </Select>
  );
}
