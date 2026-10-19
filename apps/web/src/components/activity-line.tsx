"use client";

import { ArrowRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { TaskStatus, type TaskActivity } from "@hindsight-os/shared";
import { Badge } from "@hindsight-os/ui";
import { activityChange, asActor, asNumber, asString } from "@/lib/activity";
import { useProjects } from "@/lib/api/projects";
import { formatDateTime } from "@/lib/format";
import { useActorLabel } from "@/components/actor-chip";
import { priorityKey, TaskStatusBadge } from "@/components/task-status-badge";

function Transition({ before, after }: { before: React.ReactNode; after: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      {before}
      <ArrowRight className="size-3 text-muted-foreground" aria-hidden />
      {after}
    </span>
  );
}

/**
 * One activity row, "<actor> <verb> <before → after>", per spec §5 kind. Shared by the task thread
 * and the overview feed. Project ids resolve to keys through the cached project list; parent task
 * ids are not resolved (one request per row would not be worth it for a feed line).
 */
export function ActivityLine({ activity, companyId }: { activity: TaskActivity; companyId: string }) {
  const t = useTranslations("tasks.activity");
  const tt = useTranslations("tasks");
  const tp = useTranslations("tasks.priority");
  const tr = useTranslations("tasks.relation");
  const label = useActorLabel(companyId);
  const projects = useProjects(companyId);
  const actor = label(activity.actor) ?? tt("someone");
  const change = activityChange(activity);

  let detail: React.ReactNode = null;
  switch (activity.kind) {
    case "status_changed": {
      const before = TaskStatus.safeParse(change.before);
      const after = TaskStatus.safeParse(change.after);
      detail = <Transition before={before.success ? <TaskStatusBadge status={before.data} /> : null} after={after.success ? <TaskStatusBadge status={after.data} /> : null} />;
      break;
    }
    case "priority_changed":
      detail = <Transition before={<span>{tp(priorityKey(asNumber(change.before) ?? 0))}</span>} after={<span>{tp(priorityKey(asNumber(change.after) ?? 0))}</span>} />;
      break;
    case "assigned":
      detail = <Transition before={<span>{label(asActor(change.before)) ?? t("unassigned")}</span>} after={<span>{label(asActor(change.after)) ?? t("unassigned")}</span>} />;
      break;
    case "project_changed": {
      const name = (value: unknown) => {
        const id = asString(value);
        return id ? (projects.data?.find((project) => project.id === id)?.key ?? id) : t("none");
      };
      detail = <Transition before={<span className="font-mono">{name(change.before)}</span>} after={<span className="font-mono">{name(change.after)}</span>} />;
      break;
    }
    case "relation_added":
    case "relation_removed": {
      const kind = asString(activity.data.kind);
      detail = kind ? <Badge variant="outline">{tr(kind)}</Badge> : null;
      break;
    }
    case "created": {
      const identifier = asString(activity.data.identifier);
      detail = identifier ? <span className="font-mono">{identifier}</span> : null;
      break;
    }
    default:
      detail = null;
  }

  return (
    <div data-activity-kind={activity.kind} className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[12px] leading-[17px] text-muted-foreground">
      <span className="font-medium text-foreground">{actor}</span>
      <span>{t(activity.kind)}</span>
      {detail}
      <time dateTime={activity.createdAt} className="ml-auto tabular-nums">
        {formatDateTime(activity.createdAt)}
      </time>
    </div>
  );
}
