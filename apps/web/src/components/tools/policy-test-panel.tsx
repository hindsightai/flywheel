"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toolDisplayName, type Agent, type ToolPolicy, type ToolPolicyTestResult, type ToolProfile } from "@hindsight-os/shared";
import { Badge, Button, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hindsight-os/ui";
import { useTestToolPolicies, useToolsForAgent } from "@/lib/api/tool-access";

const DECISION_TONE = { allow: "success", deny: "destructive", require_approval: "warning", rate_limited: "warning" } as const;

/**
 * "What would happen if this agent called this tool?" — answered by the server running the same pure decision the
 * real call runs, over the same rows, rather than by the page re-implementing the order in JavaScript. Nothing is
 * called: the endpoint decides and returns, which is why there is no confirmation step and no undo.
 */
export function PolicyTestPanel({ companyId, agents, policies, profiles, onClose }: { companyId: string; agents: Agent[]; policies: ToolPolicy[]; profiles: ToolProfile[]; onClose: () => void }) {
  const t = useTranslations("tools");
  const [agentId, setAgentId] = useState<string | null>(null);
  const [entryId, setEntryId] = useState<string | null>(null);
  const [result, setResult] = useState<ToolPolicyTestResult | null>(null);
  const tools = useToolsForAgent(companyId, agentId ?? "", agentId !== null);
  const check = useTestToolPolicies(companyId);

  const namedPolicy = (ids: string[]) => policies.find((policy) => ids.includes(policy.id))?.name ?? t("unnamedRule");
  const namedProfile = (ids: string[]) => profiles.find((profile) => ids.includes(profile.id))?.name ?? t("unnamedProfile");

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-[17px]">
      <div className="flex flex-wrap items-center gap-3">
        <Select
          value={agentId ?? undefined}
          onValueChange={(value) => {
            setAgentId(value);
            setEntryId(null);
            setResult(null);
          }}
        >
          <SelectTrigger aria-label={t("agent")} className="w-full sm:w-[220px]">
            <SelectValue placeholder={t("agentPlaceholder")} />
          </SelectTrigger>
          <SelectContent>
            {agents.filter((agent) => agent.status !== "retired").map((agent) => (
              <SelectItem key={agent.id} value={agent.id}>
                {agent.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={entryId ?? undefined}
          disabled={agentId === null || (tools.data ?? []).length === 0}
          onValueChange={(value) => {
            setEntryId(value);
            setResult(null);
          }}
        >
          <SelectTrigger aria-label={t("tool")} className="w-full sm:w-[260px]">
            <SelectValue placeholder={t("toolPlaceholder")} />
          </SelectTrigger>
          <SelectContent>
            {(tools.data ?? []).map((entry) => (
              <SelectItem key={entry.id} value={entry.id}>
                {entry.title ?? toolDisplayName(entry.toolName)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          variant="default"
          size="sm"
          disabled={agentId === null || entryId === null || check.isPending}
          onClick={() => {
            if (!agentId || !entryId) return;
            check.mutate({ agentId, catalogEntryId: entryId }, { onSuccess: setResult });
          }}
        >
          {t("check")}
        </Button>
        <Button variant="outline" size="sm" onClick={onClose}>
          {t("close")}
        </Button>
      </div>
      <p className="text-[12px] leading-[17px] text-muted-foreground">{t("tryHint")}</p>
      {result ? (
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={DECISION_TONE[result.decision]}>{t(`decision.${result.decision}`)}</Badge>
          <span className="text-[13px] leading-[19px] text-foreground">{t(`reason.${result.reason}`, { policy: namedPolicy(result.policyIds), profile: namedProfile(result.profileIds) })}</span>
        </div>
      ) : null}
    </div>
  );
}
