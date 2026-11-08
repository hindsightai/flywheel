"use client";

import type { OrgChartNode } from "@hindsight-os/shared";
import { Identity } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { AgentStatusBadge } from "@/components/agent-status-badge";
import { AgentAvatar } from "@/components/agent-character/agent-avatar";

/** Spec §8: a vertical tree; clicking a node opens the agent, where the manager can be changed. */
export function OrgChartTree({ roots, slug, working }: { roots: OrgChartNode[]; slug: string; working: ReadonlySet<string> }) {
  return (
    <ul role="tree" className="flex flex-col gap-3">
      {roots.map((node) => (
        <OrgNode key={node.id} node={node} slug={slug} working={working} />
      ))}
    </ul>
  );
}

function OrgNode({ node, slug, working }: { node: OrgChartNode; slug: string; working: ReadonlySet<string> }) {
  const hasReports = node.reports.length > 0;
  return (
    <li role="treeitem" aria-expanded={hasReports ? true : undefined} className="flex flex-col gap-2">
      <Link href={`/c/${slug}/agents/${node.id}`} className="inline-flex w-full max-w-[420px] items-center gap-3 rounded-lg border border-border bg-card px-3 py-2.5 transition-colors hover:bg-accent/60">
        <AgentAvatar id={node.id} name={node.name} size="md" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-[13px] font-medium text-foreground">{node.name}</span>
          <span className="truncate text-[12px] text-muted-foreground">{node.title}</span>
        </span>
        <AgentStatusBadge status={node.status} working={working.has(node.id)} />
      </Link>
      {hasReports ? (
        <ul role="group" className="ml-5 flex flex-col gap-2 border-l border-border pl-5">
          {node.reports.map((report) => (
            <OrgNode key={report.id} node={report} slug={slug} working={working} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}
