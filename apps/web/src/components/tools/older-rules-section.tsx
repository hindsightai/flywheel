"use client";

import { useTranslations } from "next-intl";
import { toolDisplayName, type ToolPolicy } from "@hindsight-os/shared";
import { Button } from "@hindsight-os/ui";
import { useCompany } from "@/components/company-context";
import { useTeams } from "@/lib/api/teams";
import { isLimit, type PolicyNames } from "@/lib/tool-policies";

/** The policy types that still give reach when they are not limits. A converted block is turned off and gives none. */
const REACH_TYPES: readonly ToolPolicy["policyType"][] = [
  "allow",
  "require_approval",
  "trust_rule",
];

/** True when a policy is an older rule that still lets a team use a tool: a one-tool policy or a trust rule that is on. */
export function givesReachOnly(policy: ToolPolicy): boolean {
  return (
    policy.enabled &&
    !isLimit(policy) &&
    REACH_TYPES.includes(policy.policyType)
  );
}

const str = (value: unknown): string | undefined =>
  typeof value === "string" && value.length > 0 ? value : undefined;

/**
 * Task C3 review: the older rules that still let a team use a tool. Task A6 made each one a permission, and kept it
 * on, because it gives reach. Each row names the team and the tool, and reads only. Remove deletes the rule with the
 * delete route of the limits. Then the team reaches the tool only through a profile or a grant.
 *
 * A trust rule names an agent, so its team is that agent's team. Any other rule names no agent, so it holds for every
 * team. The section shows only when such a rule exists.
 */
export function OlderRulesSection({
  policies,
  names,
  busy,
  onRemove,
}: {
  policies: ToolPolicy[];
  names: PolicyNames;
  busy: boolean;
  onRemove: (policy: ToolPolicy) => void;
}) {
  const company = useCompany();
  const t = useTranslations("tools.older");
  const older = policies.filter(givesReachOnly);
  const teams = useTeams(company.id, {
    enabled: older.some(
      (policy) =>
        str((policy.selector as Record<string, unknown>).agentId) !== undefined,
    ),
  });
  if (older.length === 0) return null;

  /** The team's name, or null while the teams load. */
  const teamOf = (policy: ToolPolicy): string | null => {
    const agentId = str((policy.selector as Record<string, unknown>).agentId);
    if (!agentId) return t("everyTeam");
    if (!teams.data) return null;
    return (
      teams.data.items.find((team) => team.agentIds.includes(agentId))?.name ??
      t("noTeam")
    );
  };
  const toolOf = (policy: ToolPolicy): string => {
    const selector = policy.selector as Record<string, unknown>;
    const toolName = str(selector.toolName);
    const connectionId = str(selector.connectionId);
    const connection = connectionId
      ? (names.connections?.[connectionId] ?? undefined)
      : undefined;
    if (toolName)
      return connection
        ? t("toolIn", { tool: toolDisplayName(toolName), connection })
        : toolDisplayName(toolName);
    return connection ?? policy.name;
  };

  return (
    <section
      className="flex flex-col gap-3"
      aria-labelledby="older-rules-heading"
      data-testid="older-rules"
    >
      <h2
        id="older-rules-heading"
        className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground"
      >
        {t("heading")}
      </h2>
      <p className="max-w-[72ch] text-[12px] leading-[17px] text-muted-foreground">
        {t("hint")}
      </p>
      <ul className="overflow-hidden rounded-lg border border-border bg-card">
        {older.map((policy) => {
          const team = teamOf(policy);
          return (
            <li
              key={policy.id}
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-border px-4 py-2.5 first:border-t-0"
              data-testid="older-rule"
            >
              <p className="min-w-0 text-[13px] leading-[19px]">
                {team ? (
                  <span className="font-medium text-foreground">{team}: </span>
                ) : null}
                <span className="text-muted-foreground">{toolOf(policy)}</span>
              </p>
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => onRemove(policy)}
                aria-label={t("removeLabel", { name: policy.name })}
              >
                {t("remove")}
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
