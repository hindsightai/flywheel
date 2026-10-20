"use client";

import { useState, type FormEvent } from "react";
import { MessageSquare, Pencil, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Run, TaskComment, TaskDetail, ThreadItem } from "@hindsight-os/shared";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  Avatar,
  Button,
  buttonVariants,
  IconButton,
  Label,
  Textarea,
} from "@hindsight-os/ui";
import { useMe } from "@/lib/api/me";
import { isLiveStatus, useTaskRuns } from "@/lib/api/runs";
import { useDeleteComment, usePatchComment, useThread } from "@/lib/api/tasks";
import { formatDateTime } from "@/lib/format";
import { ActivityLine, useProjectKeys } from "@/components/activity-line";
import { useActorLabel } from "@/components/actor-chip";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { Markdown } from "@/components/markdown";
import { CardSkeleton } from "@/components/page-skeleton";
import { LiveRunBlock } from "@/components/runs/live-run-block";
import { CommentComposer } from "@/components/tasks/comment-composer";
import { InteractionCard } from "@/components/tasks/interaction-card";

type Entry = { at: string; item: ThreadItem } | { at: string; run: Run };

/** When a thread item happened. An interaction is timed by the moment the agent asked (Task 5 starts sending them). */
function threadItemAt(item: ThreadItem): string {
  if (item.type === "comment") return item.comment.createdAt;
  if (item.type === "activity") return item.activity.createdAt;
  return item.interaction.createdAt;
}

/** Runs slot into the thread at their creation time; the `run_started`/`run_finished` rows are dropped because the block carries the same facts. */
export function mergeRuns(items: ThreadItem[], runs: Run[]): Entry[] {
  const shown = new Set(runs.map((run) => run.id));
  const entries: Entry[] = items
    .filter((item) => item.type !== "activity" || !((item.activity.kind === "run_started" || item.activity.kind === "run_finished") && shown.has(String(item.activity.data.runId ?? ""))))
    .map((item) => ({ at: threadItemAt(item), item }));
  for (const run of runs) entries.push({ at: run.createdAt, run });
  return entries.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

/** Spec §5 thread: comments and activity merged ascending by the server (`commented` rows already suppressed), with each run of the task in its place. */
export function TaskThread({ companyId, task }: { companyId: string; task: TaskDetail }) {
  const t = useTranslations("task");
  const thread = useThread(companyId, task.id);
  const runs = useTaskRuns(companyId, task.id);
  const me = useMe();
  const projectKeys = useProjectKeys(companyId);

  if (thread.isPending) return <CardSkeleton className="h-40" />;
  if (thread.error) return <ErrorState error={thread.error} onRetry={() => void thread.refetch()} />;
  const runItems = runs.data?.items ?? [];
  const entries = mergeRuns(thread.data.items, runItems);
  const liveRun = runItems.some((run) => isLiveStatus(run.status));
  const own = (comment: TaskComment) => comment.author?.kind === "user" && comment.author.id === me.data?.user.id;

  return (
    <div className="flex flex-col gap-4">
      {entries.length === 0 ? (
        <EmptyState icon={MessageSquare} title={t("threadEmpty")} description={t("threadEmptyHint")} />
      ) : (
        <ol aria-label={t("tabThread")} className="flex flex-col gap-3">
          {entries.map((entry) =>
            "run" in entry ? (
              <li key={`run-${entry.run.id}`}>
                <LiveRunBlock run={entry.run} task={task} companyId={companyId} />
              </li>
            ) : entry.item.type === "comment" ? (
              <li key={`comment-${entry.item.comment.id}`}>
                <CommentItem comment={entry.item.comment} companyId={companyId} own={own(entry.item.comment)} />
              </li>
            ) : entry.item.type === "activity" ? (
              <li key={`activity-${entry.item.activity.id}`} className="px-[21px]">
                <ActivityLine activity={entry.item.activity} companyId={companyId} projectKeys={projectKeys} />
              </li>
            ) : (
              // Read-only on purpose: the thread is the record of what was asked and answered, and the form that
              // answers it lives once, in TaskDecisions above the description, so there is one answer surface.
              <li key={`interaction-${entry.item.interaction.id}`}>
                <InteractionCard interaction={entry.item.interaction} companyId={companyId} readOnly />
              </li>
            ),
          )}
        </ol>
      )}
      <CommentComposer companyId={companyId} taskId={task.id} liveRun={liveRun} />
    </div>
  );
}

function CommentItem({ comment, companyId, own }: { comment: TaskComment; companyId: string; own: boolean }) {
  const t = useTranslations("task");
  const tt = useTranslations("tasks");
  const label = useActorLabel(companyId);
  const patch = usePatchComment(companyId);
  const remove = useDeleteComment(companyId);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(comment.body);
  const author = label(comment.author) ?? tt("someone");

  const save = (event: FormEvent) => {
    event.preventDefault();
    const body = draft.trim();
    if (!body || patch.isPending) return;
    patch.mutate({ commentId: comment.id, patch: { body } }, { onSuccess: () => setEditing(false) });
  };

  return (
    <article aria-label={author} className="flex flex-col gap-2 rounded-[16px] border border-border bg-card p-[21px]">
      <header className="flex items-center gap-2 text-[12px] leading-[17px] text-muted-foreground">
        <Avatar name={author} size="xs" />
        <span className="font-medium text-foreground">{author}</span>
        <time dateTime={comment.createdAt} className="tabular-nums">
          {formatDateTime(comment.createdAt)}
        </time>
        {comment.editedAt ? <span>· {t("edited")}</span> : null}
        {own && !editing ? (
          <span className="ml-auto flex items-center gap-1">
            <IconButton
              aria-label={t("editComment")}
              onClick={() => {
                setDraft(comment.body);
                setEditing(true);
              }}
            >
              <Pencil />
            </IconButton>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <IconButton aria-label={t("deleteComment")} disabled={remove.isPending}>
                  <Trash2 />
                </IconButton>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{t("deleteCommentHeading")}</AlertDialogTitle>
                  <AlertDialogDescription>{t("deleteCommentDescription")}</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
                  <AlertDialogAction className={buttonVariants({ variant: "destructive" })} onClick={() => remove.mutate(comment.id)}>
                    {t("confirmDeleteComment")}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </span>
        ) : null}
      </header>
      {editing ? (
        <form onSubmit={save} className="flex flex-col gap-2">
          <Label htmlFor={`comment-${comment.id}`} className="sr-only">
            {t("editComment")}
          </Label>
          <Textarea id={`comment-${comment.id}`} value={draft} onChange={(event) => setDraft(event.target.value)} rows={4} autoFocus />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(false)}>
              {t("cancel")}
            </Button>
            <Button type="submit" variant="outline" size="sm" disabled={patch.isPending || !draft.trim()}>
              {t("saveComment")}
            </Button>
          </div>
        </form>
      ) : (
        <Markdown>{comment.body}</Markdown>
      )}
    </article>
  );
}
