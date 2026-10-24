"use client";

import { useTranslations } from "next-intl";
import { AGENT_ROLES, AgentRole } from "@hindsight-os/shared";
import { cn, RadioGroup, RadioGroupItem } from "@hindsight-os/ui";

/**
 * P10a: the Chief of Staff is not offered. There is one per company and onboarding hires her; `agents.roles.chief_of_staff`
 * stays in the catalogue so her role still reads as a label everywhere she is shown.
 */
const OFFERED_ROLES = AGENT_ROLES.filter((role) => role !== "chief_of_staff");

/**
 * One preset tile per role a hand hire can make. Each radio is named by its label alone (aria-labelledby) and described
 * by the one-line description, so screen readers and tests hear "CEO", not the sentence. The whole tile is the click target.
 */
export function RolePicker({ value, onChange, label }: { value: AgentRole; onChange: (role: AgentRole) => void; label: string }) {
  const t = useTranslations("agents.roles");
  return (
    <RadioGroup
      value={value}
      onValueChange={(next) => {
        const parsed = AgentRole.safeParse(next);
        if (parsed.success) onChange(parsed.data);
      }}
      aria-label={label}
      className="gap-2 sm:grid-cols-3"
    >
      {OFFERED_ROLES.map((role) => {
        const selected = role === value;
        return (
          <label
            key={role}
            htmlFor={`role-${role}`}
            className={cn(
              "flex cursor-pointer items-start gap-2.5 rounded-[12px] border border-border bg-card p-3 transition-colors hover:bg-accent",
              selected && "border-primary/40 bg-primary/5",
            )}
          >
            <RadioGroupItem id={`role-${role}`} value={role} aria-labelledby={`role-${role}-label`} aria-describedby={`role-${role}-description`} className="mt-0.5" />
            <span className="flex min-w-0 flex-col gap-0.5">
              <span id={`role-${role}-label`} className="text-[13px] font-medium leading-[19px] text-foreground">
                {t(`${role}.label`)}
              </span>
              <span id={`role-${role}-description`} className="text-[12px] leading-[17px] text-muted-foreground">
                {t(`${role}.description`)}
              </span>
            </span>
          </label>
        );
      })}
    </RadioGroup>
  );
}
