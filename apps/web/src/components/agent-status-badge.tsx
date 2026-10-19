"use client";

import { useTranslations } from "next-intl";
import type { AgentStatus } from "@hindsight-os/shared";
import { Badge, type BadgeProps } from "@hindsight-os/ui";

const VARIANT: Record<AgentStatus, BadgeProps["variant"]> = { active: "success", paused: "warning", retired: "outline", pending_approval: "info" };

export function AgentStatusBadge({ status }: { status: AgentStatus }) {
  const t = useTranslations("agents.status");
  return (
    <Badge variant={VARIANT[status]} dot={status === "active"}>
      {t(status)}
    </Badge>
  );
}
