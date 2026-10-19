"use client";

import { useTranslations } from "next-intl";
import type { Agent } from "@hindsight-os/shared";
import { Avatar, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { AgentRoleBadge } from "@/components/agent-role-badge";
import { AgentStatusBadge } from "@/components/agent-status-badge";
import { BlockedReasonLine } from "@/components/blocked-reason";

/** Roadmap P0: name, role, title, status, manager. P2: the agent's reason sentence under its status. */
export function AgentsTable({ agents, slug }: { agents: Agent[]; slug: string }) {
  const t = useTranslations("agents");
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t("columns.name")}</TableHead>
          <TableHead>{t("columns.role")}</TableHead>
          <TableHead>{t("columns.title")}</TableHead>
          <TableHead>{t("columns.status")}</TableHead>
          <TableHead>{t("columns.manager")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {agents.map((agent) => {
          const manager = agent.reportsToAgentId ? byId.get(agent.reportsToAgentId) : undefined;
          return (
            <TableRow key={agent.id}>
              <TableCell>
                <Link href={`/c/${slug}/agents/${agent.id}`} className="inline-flex items-center gap-3 text-[13px] font-medium text-foreground hover:underline">
                  <Avatar name={agent.name} size="sm" aria-hidden />
                  {agent.name}
                </Link>
              </TableCell>
              <TableCell>
                <AgentRoleBadge role={agent.role} />
              </TableCell>
              <TableCell className="text-[13px] text-muted-foreground">{agent.title}</TableCell>
              <TableCell>
                <AgentStatusBadge status={agent.status} />
                <BlockedReasonLine reason={agent.runtime.blockedReason} className="mt-1" />
              </TableCell>
              <TableCell className="text-[13px]">{manager ? manager.name : <span className="text-muted-foreground">{t("noManager")}</span>}</TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
