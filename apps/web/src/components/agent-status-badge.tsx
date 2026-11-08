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

/**
 * An active agent reads "Working" while a run of its own is going, and "Idle" when none is. "Active" only said the
 * agent was not paused or retired, and a person read it as "working now".
 */
export function AgentStatusBadge({ status, runtime, working }: { status: AgentStatus; runtime?: Pick<AgentRuntimeState, "blockedReason"> | undefined; working: boolean }) {
  const t = useTranslations("agents.status");
  if (isStopped(status, runtime)) {
    return (
      <Badge variant="warning" dot>
        {t("stopped")}
      </Badge>
    );
  }
  if (status === "active") {
    return (
      <Badge variant={working ? "success" : "outline"} dot={working} data-testid="agent-status" data-working={working}>
        {t(working ? "working" : "idle")}
      </Badge>
    );
  }
  return (
    <Badge variant={VARIANT[status]}>
      {t(status)}
    </Badge>
  );
}
