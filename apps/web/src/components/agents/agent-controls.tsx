"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Agent } from "@hindsight-os/shared";
import { Button } from "@hindsight-os/ui";
import { useClearAgentError, usePauseAgent, useResumeAgent, useWakeAgent } from "@/lib/api/agents";

/** Wake, Pause or Resume, and Clear error when there is one; nothing for a retired agent. */
export function AgentControls({ agent }: { agent: Agent }) {
  const t = useTranslations("agents.controls");
  const wake = useWakeAgent(agent.companyId, agent.id);
  const pause = usePauseAgent(agent.companyId, agent.id);
  const resume = useResumeAgent(agent.companyId, agent.id);
  const clear = useClearAgentError(agent.companyId, agent.id);
  if (agent.status === "retired") return null;
  return (
    <span className="inline-flex items-center gap-2">
      {agent.runtime.lastError ? (
        <Button variant="outline" disabled={clear.isPending} onClick={() => clear.mutate(undefined, { onSuccess: () => toast.success(t("errorCleared")) })}>
          {t("clearError")}
        </Button>
      ) : null}
      {/*
        P10c R8: no pause control for the Chief of Staff. The server refuses the pause for every caller, so a
        button here would be a control that does nothing. She is how the Boss learns that anything else stopped.
      */}
      {agent.role === "chief_of_staff" ? null : agent.status === "paused" ? (
        <Button variant="ghost" disabled={resume.isPending} onClick={() => resume.mutate(undefined, { onSuccess: () => toast.success(t("resumed", { name: agent.name })) })}>
          {t("resume")}
        </Button>
      ) : (
        <Button variant="ghost" disabled={pause.isPending} onClick={() => pause.mutate(undefined, { onSuccess: () => toast.success(t("paused", { name: agent.name })) })}>
          {t("pause")}
        </Button>
      )}
      <Button variant="outline" disabled={wake.isPending || agent.status === "paused"} onClick={() => wake.mutate(undefined, { onSuccess: (r) => toast.success(r.refused ? t("notWoken") : t("woken", { name: agent.name })) })}>
        {t("wake")}
      </Button>
    </span>
  );
}
