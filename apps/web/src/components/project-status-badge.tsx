"use client";

import { useTranslations } from "next-intl";
import type { ProjectStatus } from "@hindsight-os/shared";
import { Badge, type BadgeProps } from "@hindsight-os/ui";

const VARIANT: Record<ProjectStatus, BadgeProps["variant"]> = { planned: "neutral", active: "default", completed: "success", cancelled: "outline" };

export function ProjectStatusBadge({ status }: { status: ProjectStatus }) {
  const t = useTranslations("projects.status");
  return (
    <Badge variant={VARIANT[status]} dot={status === "active"}>
      {t(status)}
    </Badge>
  );
}
