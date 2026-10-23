"use client";

import { useTranslations } from "next-intl";
import type { Agent } from "@hindsight-os/shared";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hindsight-os/ui";

/** Radix Select items cannot have an empty value, so "no manager" is this sentinel. */
const NONE = "none";

/** Active (non-retired) agents of the company as manager candidates; the agent being edited is excluded. */
export function ManagerSelect({
  id,
  value,
  onChange,
  candidates,
  excludeId,
  disabled,
  className,
  ...aria
}: {
  id?: string | undefined;
  value: string | null;
  onChange: (managerId: string | null) => void;
  candidates: Agent[];
  excludeId?: string | undefined;
  disabled?: boolean | undefined;
  className?: string | undefined;
  "aria-describedby"?: string | undefined;
  "aria-invalid"?: boolean | undefined;
}) {
  const t = useTranslations("agents");
  const options = candidates.filter((agent) => agent.status !== "retired" && agent.id !== excludeId);
  return (
    <Select value={value ?? NONE} onValueChange={(next) => onChange(next === NONE ? null : next)} {...(disabled ? { disabled: true } : {})}>
      <SelectTrigger id={id} aria-label={t("page.manager")} className={className} {...aria}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NONE}>{t("noManager")}</SelectItem>
        {options.map((agent) => (
          <SelectItem key={agent.id} value={agent.id} description={agent.title}>
            {agent.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
