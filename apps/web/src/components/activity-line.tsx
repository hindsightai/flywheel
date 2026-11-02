"use client";

import { useMemo } from "react";
import { ArrowRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { BlockedReason, RunBilling, RunOutcome, TaskStatus, type TaskActivity } from "@hindsight-os/shared";
import { Badge } from "@hindsight-os/ui";
import { activityChange, asActor, asNumber, asString } from "@/lib/activity";
import { renderBlockedSentence } from "@/lib/blocked-reason";
import { useProjects } from "@/lib/api/projects";
import { formatDateTime, formatMoney } from "@/lib/format";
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

/** Project id → key from the cached project list, resolved once by the feed or thread and passed to every row. */
export function useProjectKeys(companyId: string): ReadonlyMap<string, string> {
  const projects = useProjects(companyId);
  return useMemo(() => new Map((projects.data ?? []).map((project) => [project.id, project.key])), [projects.data]);
}

/**
 * One activity row, "<actor> <verb> <before → after>", per spec §5 kind. Shared by the task thread
 * and the overview feed. Project ids resolve to keys through `projectKeys` (see useProjectKeys); parent
 * task ids are not resolved (one request per row would not be worth it for a feed line). The absolute time is the
 * detail view's (the task); a feed passes `time="none"` and puts a relative time on the row itself, per DESIGN.md.
 */
export function ActivityLine({ activity, companyId, projectKeys, time = "absolute" }: { activity: TaskActivity; companyId: string; projectKeys: ReadonlyMap<string, string>; time?: "absolute" | "none" }) {
  const t = useTranslations("tasks.activity");
  const tt = useTranslations("tasks");
  const tp = useTranslations("tasks.priority");
  const tr = useTranslations("tasks.relation");
  const to = useTranslations("tasks.activity.outcome");
  const label = useActorLabel(companyId);
  // Rows the runtime writes have no actor: blocked, unblocked, wake_refused. They read as "The runtime …", never "Someone …".
  const actor = label(activity.actor) ?? (activity.actor === null ? t("runtime") : tt("someone"));
  const change = activityChange(activity);

  let detail: React.ReactNode = null;
  // A send-back names the stage it went back to: "Chris sent it back to Drafting". Any other move keeps the plain verb.
  const moved = activity.kind === "transitioned" ? activity.data : null;
  const backTo = moved?.sentBack === true ? asString(moved.toStage) : null;
  // Run seven, faults N2 and N4: a child's review is a stage on the child, and a deliverable opened again goes back.
  const reviewIn = moved?.childReview === "entered" ? asString(moved.toStage) : null;
  const reviewBack = moved?.childReview === "sent_back";
  const reopenedIn = moved?.reopened === true ? asString(moved.toStage) : null;
  const verb: string = backTo
    ? t("sentBack", { stage: backTo })
    : reviewIn
      ? t("childReviewEntered", { stage: reviewIn, round: asNumber(moved?.round) ?? 1 })
      : reviewBack
        ? t("childReviewSentBack")
        : reopenedIn
          ? t("reopenedIn", { stage: reopenedIn })
          : t(activity.kind);
  switch (activity.kind) {
    case "transitioned": {
      const note = backTo || reviewIn || reviewBack || reopenedIn ? asString(activity.data.note) : null;
      detail = note ? <span className="text-foreground">{note}</span> : null;
      break;
    }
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
        return id ? (projectKeys.get(id) ?? id) : t("none");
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
    case "blocked":
    case "wake_refused": {
      // The sentence, from the same catalog as the task header, so the thread never shows a code.
      const reason = BlockedReason.safeParse({ code: activity.data.code, params: activity.data.params ?? {}, since: activity.createdAt });
      detail = reason.success ? <span className="text-foreground">{renderBlockedSentence(reason.data)}</span> : null;
      break;
    }
    case "run_finished": {
      const outcome = RunOutcome.safeParse(activity.data.outcome);
      const cents = asNumber(activity.data.costCents);
      // A subscription paid for the run, so the cents the adapter reported are a list price nobody is charged. The
      // ledger books such a run as `included` at zero. The line shows no cost for it.
      const included = RunBilling.safeParse(activity.data.billing).data === "subscription";
      detail = (
        <span className="inline-flex items-center gap-1.5">
          {outcome.success ? <span>{to(outcome.data)}</span> : null}
          {!included && cents !== null ? <span className="tabular-nums">· {formatMoney(cents)}</span> : null}
        </span>
      );
      break;
    }
    // P3 and P5a: each of these carries one thing worth naming, and each is already on the row.
    case "approval_requested":
    case "question_asked": {
      const title = asString(activity.data.title);
      detail = title ? <span className="text-foreground">{title}</span> : null;
      break;
    }
    case "tool_call": {
      // A browser event rides the tool_call kind with `browser: true`; it is named in words, not by a tool.
      if (activity.data.browser === true) {
        const event = asString(activity.data.event);
        detail = event ? <span className="text-foreground">{t(`browserEvent.${event}` as never)}</span> : null;
        break;
      }
      const tool = asString(activity.data.toolName);
      detail = tool ? <span className="font-mono text-foreground">{tool}</span> : null;
      break;
    }
    case "secret_proposal": {
      // The key's name, never a value: the vault never gives one back and this row is read by anyone on the task.
      const key = asString(activity.data.key);
      detail = key ? <span className="font-mono text-foreground">{key}</span> : null;
      break;
    }
    default:
      detail = null;
  }

  return (
    <div data-activity-kind={activity.kind} className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[12px] leading-[17px] text-muted-foreground">
      <span className="font-medium text-foreground">{actor}</span>
      <span>{verb}</span>
      {detail}
      {time === "absolute" ? (
        <time dateTime={activity.createdAt} className="ml-auto tabular-nums">
          {formatDateTime(activity.createdAt)}
        </time>
      ) : null}
    </div>
  );
}
