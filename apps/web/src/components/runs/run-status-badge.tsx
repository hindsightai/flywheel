"use client";

import { useTranslations } from "next-intl";
import type { RunStatus } from "@hindsight-os/shared";
import { Badge, type BadgeProps } from "@hindsight-os/ui";

const VARIANT: Record<RunStatus, BadgeProps["variant"]> = { queued: "info", running: "default", completed: "success", failed: "destructive", cancelled: "outline", scheduled_retry: "warning" };

export function RunStatusBadge({ status }: { status: RunStatus }) {
  const t = useTranslations("runs.status");
  return (
    <Badge variant={VARIANT[status]} dot={status === "running"}>
      {t(status)}
    </Badge>
  );
}
