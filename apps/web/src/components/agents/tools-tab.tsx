"use client";

import { Wrench } from "lucide-react";
import { useTranslations } from "next-intl";
import { toolDisplayName, type ToolCatalogEntry, type ToolRiskLevel } from "@hindsight-os/shared";
import { Badge } from "@hindsight-os/ui";
import { useToolConnections, useToolsForAgent } from "@/lib/api/tool-access";
import { useAgentTrust } from "@/lib/api/trust";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { TableSkeleton } from "@/components/page-skeleton";
import { AgentConnections } from "@/components/agents/agent-connections";

const RISK_TONE: Record<ToolRiskLevel, "neutral" | "warning" | "destructive"> = { read: "neutral", write: "warning", destructive: "destructive" };

/**
 * What this agent can reach right now, grouped by where it comes from — the same answer its own tool list gives
 * it, read from the same endpoint, so the page and the agent cannot disagree.
 *
 * An agent under review gets the sentence instead of the list, because the fence is enforced before any profile
 * is consulted: no connector tool maps to one of the three classes a reviewed agent's boundary can name, so the
 * honest answer is "none, and here is why", not an empty table.
 */
export function ToolsTab({ companyId, agentId }: { companyId: string; agentId: string }) {
  const t = useTranslations("tools");
  // The effect badge reads exactly as it does on the connection's catalog, from the same key.
  const ta = useTranslations("connectors");
  const tools = useToolsForAgent(companyId, agentId);
  const trust = useAgentTrust(companyId, agentId);
  const connections = useToolConnections(companyId);

  if (tools.isPending || trust.isPending) return <TableSkeleton rows={3} />;
  if (tools.error) return <ErrorState error={tools.error} onRetry={() => void tools.refetch()} />;
  if (trust.error) return <ErrorState error={trust.error} onRetry={() => void trust.refetch()} />;

  if (trust.data.preset === "low_trust_review") return <p className="text-[13px] leading-[19px] text-muted-foreground">{t("agentReviewed")}</p>;
  // The switches draw above the list, also when the list is empty: a tool switched off is not on it.
  const switches = <AgentConnections companyId={companyId} agentId={agentId} />;
  if (tools.data.length === 0)
    return (
      <div className="flex flex-col gap-6">
        {switches}
        <EmptyState icon={Wrench} title={t("agentEmpty")} description={t("agentHint")} />
      </div>
    );

  const names = new Map((connections.data ?? []).map((connection) => [connection.id, connection.name]));
  const groups = new Map<string, ToolCatalogEntry[]>();
  for (const entry of tools.data) {
    const group = groups.get(entry.connectionId) ?? [];
    group.push(entry);
    groups.set(entry.connectionId, group);
  }

  return (
    <div className="flex flex-col gap-4">
      {switches}
      <p className="text-[12px] leading-[17px] text-muted-foreground">{t("agentHint")}</p>
      {[...groups].map(([connectionId, entries]) => (
        <section key={connectionId} className="flex flex-col gap-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{names.get(connectionId) ?? entries[0]?.name.split("__")[0] ?? connectionId}</h3>
          <ul className="flex flex-col overflow-hidden rounded-lg border border-border bg-card">
            {entries.map((entry) => (
              <li key={entry.id} className="flex flex-wrap items-center gap-3 border-b border-border/40 px-[21px] py-3 last:border-b-0">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-[13px] text-foreground">{entry.title ?? toolDisplayName(entry.toolName)}</span>
                  <span className="text-[12px] leading-[17px] text-muted-foreground">{entry.description}</span>
                </div>
                <Badge variant={RISK_TONE[entry.riskLevel]}>{ta(`risk.${entry.riskLevel}`)}</Badge>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
