"use client";

import { useTranslations } from "next-intl";
import type { AgentRole } from "@hindsight-os/shared";
import { Badge } from "@hindsight-os/ui";

/** The preset the agent was hired from; read-only in P0. */
export function AgentRoleBadge({ role }: { role: AgentRole }) {
  const t = useTranslations("agents.roles");
  return <Badge variant="outline">{t(`${role}.label`)}</Badge>;
}
