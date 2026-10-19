"use client";

import { useState, type FormEvent } from "react";
import { MessageSquare, Pencil, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import type { TaskComment } from "@hindsight-os/shared";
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
import { useDeleteComment, usePatchComment, useThread } from "@/lib/api/tasks";
import { formatDateTime } from "@/lib/format";
import { ActivityLine, useProjectKeys } from "@/components/activity-line";
import { useActorLabel } from "@/components/actor-chip";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { Markdown } from "@/components/markdown";
import { CardSkeleton } from "@/components/page-skeleton";
import { CommentComposer } from "@/components/tasks/comment-composer";

/** Spec §5 thread: comments and activity merged ascending by the server; `commented` rows are already suppressed. */
export function TaskThread({ companyId, taskId }: { companyId: string; taskId: string }) {
  const t = useTranslations("task");
  const thread = useThread(companyId, taskId);
  const me = useMe();
  const projectKeys = useProjectKeys(companyId);

  if (thread.isPending) return <CardSkeleton className="h-40" />;
  if (thread.error) return <ErrorState error={thread.error} onRetry={() => void thread.refetch()} />;
  const items = thread.data.items;
  const own = (comment: TaskComment) => comment.author?.kind === "user" && comment.author.id === me.data?.user.id;

  return (
    <div className="flex flex-col gap-4">
      {items.length === 0 ? (
        <EmptyState icon={MessageSquare} title={t("threadEmpty")} description={t("threadEmptyHint")} />
      ) : (
        <ol aria-label={t("tabThread")} className="flex flex-col gap-3">
          {items.map((item) =>
            item.type === "comment" ? (
              <li key={`comment-${item.comment.id}`}>
                <CommentItem comment={item.comment} companyId={companyId} own={own(item.comment)} />
              </li>
            ) : (
              <li key={`activity-${item.activity.id}`} className="px-[21px]">
                <ActivityLine activity={item.activity} companyId={companyId} projectKeys={projectKeys} />
              </li>
            ),
          )}
        </ol>
      )}
      <CommentComposer companyId={companyId} taskId={taskId} />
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
