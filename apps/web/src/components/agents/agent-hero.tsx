"use client";

import { useState } from "react";
import { MoreHorizontal, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Agent } from "@hindsight-os/shared";
import { Button, Popover, PopoverTrigger, PopoverContent } from "@hindsight-os/ui";
import { useHarnesses } from "@/lib/api/harnesses";
import { useWorkingAgents } from "@/lib/api/runs";
import { AgentFace } from "@/components/agent-character/agent-face";
import { AgentRoleBadge } from "@/components/agent-role-badge";
import { AgentStatusBadge } from "@/components/agent-status-badge";
import { BlockedReasonLine } from "@/components/blocked-reason";
import { AgentControls } from "@/components/agents/agent-controls";
import { harnessLine } from "@/components/agents/agent-rows";
import { RetireAgentButton } from "@/components/agents/retire-agent-button";
import { NewTaskDialog } from "@/components/tasks/new-task-dialog";

/** The size of the agent character next to the name, in CSS pixels. */
const HERO_FACE = 112;

/**
 * P9 W5: the agent's face, name, role and status, what runs it, and the row of things to do to it — assign a task,
 * wake, pause or resume, clear an error, retire. The sentence that says why it is stopped sits right under the name.
 */
export function AgentHero({ agent, managerName }: { agent: Agent; managerName: string | null | undefined }) {
  const t = useTranslations("agents.hero");
  const harnesses = useHarnesses(agent.companyId);
  const labels = new Map((harnesses.data?.items ?? []).map((h) => [h.kind, h.label]));
  const line = harnessLine(agent, labels, t("defaultModel"));
  const [assignOpen, setAssignOpen] = useState(false);
  // The rail reads the same set, so the character here and the character in the rail agree.
  const working = useWorkingAgents(agent.companyId).has(agent.id);
  const lifecycle = <>
    <AgentControls agent={agent} />
    <RetireAgentButton agent={agent} managerName={managerName} />
  </>;
  return (
    <section data-testid="agent-hero" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-4">
        <AgentFace agent={agent} working={working} size={HERO_FACE} className="-my-2" />
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[22px] font-semibold leading-[26px] tracking-[-0.02em]">{agent.name}</h1>
            <AgentRoleBadge role={agent.role} />
            <AgentStatusBadge status={agent.status} runtime={agent.runtime} working={working} />
          </div>
          <p className="text-[13px] leading-[19px] text-muted-foreground">
            {agent.title}
            {line ? <span className="font-mono text-[11px]"> · {line}</span> : null}
          </p>
          <BlockedReasonLine reason={agent.runtime.blockedReason} />
        </div>
      </div>
      {agent.status !== "retired" ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => setAssignOpen(true)}>
            <Plus />
            {t("assignTask")}
          </Button>
          <div className="hidden items-center gap-2 md:flex">{lifecycle}</div>
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="outline" className="md:hidden" aria-label={t("agentActions")}><MoreHorizontal /></Button>
            </PopoverTrigger>
            <PopoverContent aria-label={t("agentActions")} align="end" className="flex w-auto flex-col items-stretch gap-2 p-2 [&>span]:flex-col [&>span]:items-stretch">{lifecycle}</PopoverContent>
          </Popover>
        </div>
      ) : null}
      <NewTaskDialog open={assignOpen} onOpenChange={setAssignOpen} companyId={agent.companyId} defaults={{ assignee: { kind: "agent", id: agent.id } }} />
    </section>
  );
}
