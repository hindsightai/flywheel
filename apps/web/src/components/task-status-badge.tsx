"use client";

import { useTranslations } from "next-intl";
import type { TaskPriority, TaskStatus } from "@hindsight-os/shared";
import { Badge, type BadgeProps } from "@hindsight-os/ui";

/** Spec §5 statuses on the Badge tone system; in_progress carries the live dot. */
const STATUS_VARIANT: Record<TaskStatus, BadgeProps["variant"]> = {
  triage: "neutral",
  backlog: "outline",
  scheduled: "neutral",
  todo: "info",
  in_progress: "default",
  in_review: "warning",
  blocked: "destructive",
  done: "success",
  cancelled: "outline",
};

export function TaskStatusBadge({ status }: { status: TaskStatus }) {
  const t = useTranslations("tasks.status");
  return (
    <Badge variant={STATUS_VARIANT[status]} dot={status === "in_progress"}>
      {t(status)}
    </Badge>
  );
}

/** Index = the numeric priority (spec §5: 0 none, 1 urgent, 2 high, 3 medium, 4 low). */
export const PRIORITY_KEYS = ["none", "urgent", "high", "medium", "low"] as const;
export type PriorityKey = (typeof PRIORITY_KEYS)[number];

const PRIORITY_VARIANT: Record<PriorityKey, BadgeProps["variant"]> = { none: "outline", urgent: "destructive", high: "warning", medium: "info", low: "neutral" };

export function priorityKey(priority: number): PriorityKey {
  return PRIORITY_KEYS[priority] ?? "none";
}

/** Renders nothing for priority 0; callers show a dash or "No priority" where a blank would read as missing data. */
export function PriorityBadge({ priority }: { priority: TaskPriority }) {
  const t = useTranslations("tasks.priority");
  const key = priorityKey(priority);
  if (key === "none") return null;
  return <Badge variant={PRIORITY_VARIANT[key]}>{t(key)}</Badge>;
}
