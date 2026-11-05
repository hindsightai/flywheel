"use client";

import { useTranslations } from "next-intl";
import { toolDisplayName, type ToolInvocationSummary, type ToolPolicyDecision } from "@hindsight-os/shared";
import { Badge, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@hindsight-os/ui";
import { useAgents } from "@/lib/api/agents";
import { useToolInvocations, useToolPolicies } from "@/lib/api/tool-access";
import { ErrorState } from "@/components/error-state";
import { useCompany } from "@/components/company-context";
import { TableSkeleton } from "@/components/page-skeleton";

const DECISION_TONE: Record<ToolPolicyDecision, "success" | "destructive" | "warning"> = { allow: "success", deny: "destructive", require_approval: "warning", rate_limited: "warning" };

/**
 * What actually happened: every call that was attempted, newest first, refused ones included. The arguments column
 * shows the keys that were sent and never a value — the server records a summary for exactly this reason, and an
 * audit trail that quoted arguments would be a second place a credential could land.
 *
 * Used twice with the same code: company-wide on the Tools page, and filtered to one connection on its own page.
 */
export function AuditTable({ connectionId }: { connectionId?: string | undefined }) {
  const company = useCompany();
  const t = useTranslations("tools");
  const calls = useToolInvocations(company.id, connectionId ? { connectionId, limit: 50 } : { limit: 50 });
  const policies = useToolPolicies(company.id);
  const agents = useAgents(company.id);

  if (calls.isPending) return <TableSkeleton rows={3} />;
  if (calls.error) return <ErrorState error={calls.error} onRetry={() => void calls.refetch()} />;
  if (calls.data.length === 0) return <p className="text-[13px] leading-[19px] text-muted-foreground">{t("audit.empty")}</p>;

  const policyName = (ids: string[]) => (policies.data ?? []).find((policy) => ids.includes(policy.id))?.name ?? t("unnamedRule");
  const agentName = (agentId: string | null) => (agentId ? ((agents.data ?? []).find((agent) => agent.id === agentId)?.name ?? t("audit.unknownAgent")) : t("audit.unknownAgent"));

  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("audit.columns.tool")}</TableHead>
            <TableHead>{t("audit.columns.agent")}</TableHead>
            <TableHead>{t("audit.columns.decision")}</TableHead>
            <TableHead>{t("audit.columns.took")}</TableHead>
            <TableHead>{t("audit.columns.arguments")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {calls.data.map((call) => (
            <AuditRow key={call.id} call={call} agentName={agentName(call.agentId)} policyName={policyName} />
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function AuditRow({ call, agentName, policyName }: { call: ToolInvocationSummary; agentName: string; policyName: (ids: string[]) => string }) {
  const t = useTranslations("tools");
  // The reason is shown for a refusal only. An allowed call already says "Allowed"; a second sentence naming the
  // profile that let it through would be noise on every successful row.
  const refused = call.decision !== null && call.decision !== "allow";
  return (
    <TableRow>
      <TableCell className="text-[13px]">
        <span className="block text-[13px] text-foreground">{toolDisplayName(call.toolName)}</span>
        {call.connectionName ? <span className="block text-[12px] text-muted-foreground">{call.connectionName}</span> : null}
      </TableCell>
      <TableCell className="text-[13px] text-muted-foreground">{agentName}</TableCell>
      <TableCell className="text-[13px]">
        {call.decision ? <Badge variant={DECISION_TONE[call.decision]}>{t(`decision.${call.decision}`)}</Badge> : null}
        {refused && call.reason ? <span className="mt-1 block text-[12px] leading-[17px] text-muted-foreground">{t(`reason.${call.reason}`, { policy: policyName(call.policyIds), profile: t("unnamedProfile") })}</span> : null}
      </TableCell>
      <TableCell className="text-[12px] tabular-nums text-muted-foreground">{call.latencyMs === null ? t("audit.noLatency") : t("audit.latency", { ms: call.latencyMs })}</TableCell>
      <TableCell className="text-[12px] text-muted-foreground">
        {call.argumentsSummary === null || call.argumentsSummary.keys.length === 0 ? (
          t("audit.noArguments")
        ) : (
          <span className="flex flex-wrap gap-1">
            {call.argumentsSummary.keys.map((key) => (
              <span key={key} className="font-mono">
                {key}
              </span>
            ))}
          </span>
        )}
      </TableCell>
    </TableRow>
  );
}
