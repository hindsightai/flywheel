"use client";

import { useTranslations } from "next-intl";
import type { Agent } from "@hindsight-os/shared";
import { Avatar, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { AgentStatusBadge } from "@/components/agent-status-badge";

/** Spec §8: name, title, status, manager, open tasks. Open tasks is a dash until phase 5. */
export function AgentsTable({ agents, slug }: { agents: Agent[]; slug: string }) {
  const t = useTranslations("agents");
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t("columns.name")}</TableHead>
          <TableHead>{t("columns.title")}</TableHead>
          <TableHead>{t("columns.status")}</TableHead>
          <TableHead>{t("columns.manager")}</TableHead>
          <TableHead className="text-right">{t("columns.openTasks")}</TableHead>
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
              <TableCell className="text-[13px] text-muted-foreground">{agent.title}</TableCell>
              <TableCell>
                <AgentStatusBadge status={agent.status} />
              </TableCell>
              <TableCell className="text-[13px]">{manager ? manager.name : <span className="text-muted-foreground">{t("noManager")}</span>}</TableCell>
              <TableCell className="text-right text-[13px] tabular-nums text-muted-foreground">—</TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
