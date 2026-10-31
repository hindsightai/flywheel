"use client";

import { useTranslations } from "next-intl";
import { blockedKind, type AgentRuntimeState, type AgentStatus } from "@hindsight-os/shared";
import { Badge, type BadgeProps } from "@hindsight-os/ui";

const VARIANT: Record<AgentStatus, BadgeProps["variant"]> = { active: "success", paused: "warning", retired: "outline", pending_approval: "info" };

/**
 * Task 6.5, B13: an active agent that a stop holds reads "Stopped".
 *
 * The status column says what a person set. The runtime says what holds the agent now. An agent that blocked
 * itself is still `active`, and "Active" hid the stop. The sentence that says why sits beside the badge.
 */
export function isStopped(status: AgentStatus, runtime: Pick<AgentRuntimeState, "blockedReason"> | undefined): boolean {
  const reason = runtime?.blockedReason ?? null;
  return status === "active" && reason !== null && reason.code !== "agent_paused" && blockedKind(reason.code) === "agent_stopped";
}

export function AgentStatusBadge({ status, runtime }: { status: AgentStatus; runtime?: Pick<AgentRuntimeState, "blockedReason"> | undefined }) {
  const t = useTranslations("agents.status");
  if (isStopped(status, runtime)) {
    return (
      <Badge variant="warning" dot>
        {t("stopped")}
      </Badge>
    );
  }
  return (
    <Badge variant={VARIANT[status]} dot={status === "active"}>
      {t(status)}
    </Badge>
  );
}
