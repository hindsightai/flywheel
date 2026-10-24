"use client";

import { useTranslations } from "next-intl";
import type { GoalStatus } from "@hindsight-os/shared";
import { Badge, type BadgeProps } from "@hindsight-os/ui";

const VARIANT: Record<GoalStatus, BadgeProps["variant"]> = { draft: "neutral", active: "default", achieved: "success", abandoned: "outline" };

export function GoalStatusBadge({ status }: { status: GoalStatus }) {
  const t = useTranslations("goals.status");
  return (
    <Badge variant={VARIANT[status]} dot={status === "active"}>
      {t(status)}
    </Badge>
  );
}
